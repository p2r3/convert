{
  description = "Convert to it! — dev shell and static site build";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    bun2nix = {
      url = "github:nix-community/bun2nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs = { self, nixpkgs, bun2nix }:
    let
      systems = [ "x86_64-linux" ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
      lib = nixpkgs.lib;

      packageJson = builtins.fromJSON (builtins.readFile ./package.json);
      electronMajor = builtins.head (
        builtins.match "[^0-9]*([0-9]+).*" packageJson.devDependencies.electron
      );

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
    in {
      devShells = forAllSystems (system:
        let pkgs = nixpkgs.legacyPackages.${system}; in {
          default = pkgs.mkShell {
            packages = [
              pkgs.bun
              pkgs.nodejs
              pkgs.git
              pkgs.gnutar
              pkgs.chromium
              bun2nix.packages.${system}.default
            ];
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
              exec ${pkgs.bun}/bin/bun ${pkgs.writeText "serve.ts" ''
                import headers from "${./src/securityHeaders.cjs}";
                import { normalize } from "node:path";

                const root = "${self.packages.${system}.web}";
                const port = Number(Bun.argv[2] || 8000);

                Bun.serve({
                  hostname: "127.0.0.1",
                  port,
                  async fetch(request) {
                    try {
                      let pathname = decodeURIComponent(new URL(request.url).pathname);
                      if (pathname.endsWith("/")) pathname += "index.html";
                      const path = normalize(root + pathname);
                      if (!path.startsWith(root + "/")) return new Response("Forbidden", { status: 403 });
                      const file = Bun.file(path);
                      if (!(await file.exists())) return new Response("Not Found", { status: 404 });
                      return new Response(file, { headers });
                    } catch {
                      return new Response("Bad Request", { status: 400 });
                    }
                  },
                });
                console.log(`Serving on http://localhost:''${port}`);
              ''} "$port"
            ''}";
            meta.description = "Static site on http://localhost:$PORT (default 8000)";
          };
        });

      packages = forAllSystems (system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          bun2nixPkg = bun2nix.packages.${system}.default;

          # generated from recipe/ and prebuilt/ during evaluation, nothing to keep in sync
          sourcesJson = pkgs.runCommand "convert-sources.json" {
            nativeBuildInputs = [ pkgs.bun ];
          } ''
            export HOME=$TMPDIR
            cp -r ${src} source
            chmod -R u+w source
            cd source
            bun scripts/nix-sources.ts > $out
          '';
          sources = builtins.fromJSON (builtins.readFile sourcesJson);

          # bun2nix 2.1.2 rejects lockfileVersion 2, but the package layout is unchanged
          bunNix = pkgs.runCommand "bun.nix" {
            nativeBuildInputs = [ bun2nix.packages.${system}.bun2nix pkgs.gnused ];
          } ''
            ${pkgs.gnused}/bin/sed 's/"lockfileVersion": [0-9][0-9]*/"lockfileVersion": 1/' ${./bun.lock} > bun.lock
            bun2nix -l bun.lock -o $out
          '';

          downloads = map (download: {
            drv = pkgs.fetchurl { url = download.url; sha256 = download.sha256; };
            hash = download.sha256;
          }) sources.downloads;
          prebuilts = map (prebuilt: {
            drv = pkgs.fetchurl { url = prebuilt.url; sha256 = prebuilt.sha256; name = prebuilt.name; };
            name = prebuilt.name;
          }) sources.prebuilts;

          seedCache = lib.concatStringsSep "\n" (
            [ "mkdir -p .cache/convert-build/downloads .cache/convert-build/prebuilts" ]
            ++ map (download: "ln -s ${download.drv} .cache/convert-build/downloads/${download.hash}") downloads
            ++ map (prebuilt: "ln -s ${prebuilt.drv} .cache/convert-build/prebuilts/${prebuilt.name}") prebuilts
          );

          commit = self.shortRev or self.dirtyShortRev or "unknown";

          common = {
            inherit src;
            nativeBuildInputs = [ pkgs.bun pkgs.git pkgs.gnutar bun2nixPkg.hook ];
            bunDeps = bun2nixPkg.fetchBunDeps { bunNix = bunNix; };
            bunInstallFlags = [ "--frozen-lockfile" "--linker=hoisted" ];
            dontRunLifecycleScripts = true;
            env = {
              PUPPETEER_SKIP_DOWNLOAD = "1";
              PUPPETEER_EXECUTABLE_PATH = "${pkgs.chromium}/bin/chromium";
              VITE_COMMIT_SHA = commit;
            };
          };

          prepare = ''
            export HOME=$TMPDIR
            ${seedCache}
            export PATH=$PWD/node_modules/.bin:$PATH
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
              platforms = [ "x86_64-linux" ];
            };
          });

          desktop = pkgs.stdenvNoCC.mkDerivation (common // {
            pname = "convert-to-it";
            version = commit;
            nativeBuildInputs = common.nativeBuildInputs ++ [ pkgs.makeWrapper ];
            buildPhase = prepare + ''
              bun run desktop:build
            '';
            installPhase = ''
              app=$out/share/convert-to-it
              mkdir -p $app/dist-electron $app/src $out/bin
              cp package.json $app/
              cp -r dist $app/dist
              cp dist-electron/main.cjs $app/dist-electron/
              cp src/electron-preload.cjs $app/src/
              makeWrapper ${pkgs."electron_${electronMajor}"}/bin/electron $out/bin/convert-to-it --add-flags "$app"
            '';
            meta = {
              description = "Truly universal browser-based file converter";
              mainProgram = "convert-to-it";
              platforms = [ "x86_64-linux" ];
            };
          });
        in {
          default = desktop;
          inherit desktop web;
        });
    };
}
