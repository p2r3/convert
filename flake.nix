{
  description = "Convert to it! — dev shell and static site build";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      # chromium isn't available on darwin, so neither is the cache:build step
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
    in {
      devShells = forAllSystems (system:
        let pkgs = nixpkgs.legacyPackages.${system}; in {
          default = pkgs.mkShell {
            packages = [ pkgs.bun pkgs.nodejs pkgs.git pkgs.gnutar pkgs.chromium ];
            env = {
              PUPPETEER_SKIP_DOWNLOAD = "1";
              PUPPETEER_EXECUTABLE_PATH = "${pkgs.chromium}/bin/chromium";
            };
          };
        });

      apps = forAllSystems (system:
        let pkgs = nixpkgs.legacyPackages.${system}; in {
          default = {
            type = "app";
            program = "${self.packages.${system}.desktop}/bin/convert-to-it";
            meta.description = "Desktop app";
          };
          web = {
            type = "app";
            program = "${pkgs.writeShellScript "convert-to-it-serve" ''
              port=''${PORT:-8000}
              echo "Serving on http://localhost:$port"
              exec ${pkgs.python3}/bin/python3 -m http.server "$port" --bind 127.0.0.1 --directory ${self.packages.${system}.web}
            ''}";
            meta.description = "Static site on http://localhost:$PORT (default 8000)";
          };
        });

      packages = forAllSystems (system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          lib = pkgs.lib;

          # bunDeps contains platform-specific packages, so its hash is per system
          # shortcut: fill in from the hash mismatch error on a new platform
          bunDepsHash = {
            x86_64-linux = "sha256-GYDTJIGaEsObrFY23wUo249BvDT4annTik9ZChc+/o4=";
            aarch64-linux = lib.fakeHash;
          };

          src = lib.cleanSourceWith {
            src = ./.;
            filter = path: _:
              !(builtins.elem (baseNameOf path) [
                ".git"
                "node_modules"
                "dist"
                "dist-electron"
                "built"
                ".cache"
                "release"
                "result"
                "flake.nix"
                "flake.lock"
              ]);
          };

          # shortcut: refresh outputHash when bun.lock changes, the mismatch error prints the new hash
          bunDeps = pkgs.stdenvNoCC.mkDerivation {
            pname = "convert-bun-deps";
            version = "0.0.0";
            src = lib.fileset.toSource {
              root = ./.;
              fileset = lib.fileset.unions [
                ./package.json
                ./bun.lock
                ./.npmrc
                ./scripts
              ];
            };
            nativeBuildInputs = [ pkgs.bun ];
            dontFixup = true;
            env = {
              PUPPETEER_SKIP_DOWNLOAD = "1";
              ELECTRON_SKIP_BINARY_DOWNLOAD = "1";
            };
            buildPhase = ''
              export HOME=$TMPDIR
              # no postinstall scripts: their /usr/bin/env shebangs don't exist in the sandbox, and the web build doesn't need them
              bun install --frozen-lockfile --no-progress --ignore-scripts
            '';
            installPhase = ''
              mkdir -p $out
              cp -a node_modules $out/node_modules
            '';
            outputHashMode = "recursive";
            outputHashAlgo = "sha256";
            outputHash = bunDepsHash.${system};
          };

          # every tarball scripts/build would otherwise download, so the real build can stay offline
          # shortcut: refresh outputHash when recipe/ or scripts/build changes, the mismatch error prints the new hash
          vendor = pkgs.stdenvNoCC.mkDerivation {
            pname = "convert-build-inputs";
            version = "0.0.0";
            inherit src;
            nativeBuildInputs = [ pkgs.bun pkgs.git pkgs.gnutar ];
            dontFixup = true;
            buildPhase = ''
              export HOME=$TMPDIR
              cp -a ${bunDeps}/node_modules node_modules
              bun run build:assemble --all
            '';
            installPhase = ''
              mkdir -p $out
              for dir in downloads prebuilts; do
                if [ -d ".cache/convert-build/$dir" ]; then
                  cp -a ".cache/convert-build/$dir" "$out/$dir"
                fi
              done
            '';
            outputHashMode = "recursive";
            outputHashAlgo = "sha256";
            outputHash = "sha256-taWBNF5AvF4lPPxwf9gPxfoJpQ52nU3NGj96//HpQvU=";
          };

          commit = self.shortRev or self.dirtyShortRev or "unknown";

          common = {
            inherit src;
            nativeBuildInputs = [ pkgs.bun pkgs.git pkgs.gnutar pkgs.nodejs ];
            env = {
              PUPPETEER_SKIP_DOWNLOAD = "1";
              PUPPETEER_EXECUTABLE_PATH = "${pkgs.chromium}/bin/chromium";
              VITE_COMMIT_SHA = commit;
            };
          };

          prepare = ''
            export HOME=$TMPDIR
            cp -a ${bunDeps}/node_modules node_modules
            chmod -R u+w node_modules
            patchShebangs node_modules
            export PATH=$PWD/node_modules/.bin:$PATH
            mkdir -p .cache/convert-build
            cp -a ${vendor}/. .cache/convert-build/
            chmod -R u+w .cache/convert-build
          '';

          web = pkgs.stdenvNoCC.mkDerivation (common // {
            pname = "convert-to-it-web";
            version = commit;
            buildPhase = prepare + ''
              bun run build
              bun run cache:build
            '';
            installPhase = ''
              mkdir -p $out
              cp -r dist/. $out/
            '';
            meta = {
              description = "Truly universal browser-based file converter";
              platforms = lib.platforms.linux;
            };
          });

          desktop = pkgs.stdenvNoCC.mkDerivation (common // {
            pname = "convert-to-it";
            version = commit;
            nativeBuildInputs = common.nativeBuildInputs ++ [ pkgs.makeWrapper ];
            buildPhase = prepare + ''
              bun run build:assemble
              tsc
              IS_DESKTOP=true vite build
              bun run cache:build
              bun run desktop:main
            '';
            installPhase = ''
              app=$out/share/convert-to-it
              mkdir -p $app/dist-electron $app/src $out/bin
              cp package.json $app/
              cp -r dist $app/dist
              cp dist-electron/main.cjs $app/dist-electron/
              cp src/electron-preload.cjs $app/src/
              makeWrapper ${pkgs.electron_45}/bin/electron $out/bin/convert-to-it --add-flags "$app"
            '';
            meta = {
              description = "Truly universal browser-based file converter";
              mainProgram = "convert-to-it";
              platforms = lib.platforms.linux;
            };
          });
        in {
          default = desktop;
          inherit desktop web;
        });
    };
}
