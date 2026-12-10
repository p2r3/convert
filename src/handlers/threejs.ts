import Formats from "src/Formats.ts";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import { InitializationError } from "src/errors.ts";

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { ColladaLoader } from "three/addons/loaders/ColladaLoader.js";
import { ThreeMFLoader } from "three/addons/loaders/3MFLoader.js";
import { USDLoader } from "three/addons/loaders/USDLoader.js";
import { VRMLLoader } from "three/addons/loaders/VRMLLoader.js";
import { TDSLoader } from "three/addons/loaders/TDSLoader.js";
import { AMFLoader } from "three/addons/loaders/AMFLoader.js";
import { KMZLoader } from "three/addons/loaders/KMZLoader.js";
import { VOXLoader } from "three/addons/loaders/VOXLoader.js";
import { MD2Loader } from "three/addons/loaders/MD2Loader.js";
import { PCDLoader } from "three/addons/loaders/PCDLoader.js";
import { XYZLoader } from "three/addons/loaders/XYZLoader.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { OBJExporter } from "three/addons/exporters/OBJExporter.js";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { PLYExporter } from "three/addons/exporters/PLYExporter.js";
import { DOMParser as WorkerDOMParser } from "linkedom/worker";
import { changeExt, decode } from "src/common/index.ts";
import { resolveSize } from "src/common/canvas.ts";
import type { ConvertOptions } from "src/Settings.ts";
import type { ConvertContext } from "src/ui/ProgressStore.ts";

function loadTextureBitmap(
  this: THREE.TextureLoader,
  url: string,
  onLoad?: (texture: THREE.Texture) => void,
  _onProgress?: unknown,
  onError?: (error: unknown) => void,
) {
  const texture = new THREE.Texture();
  texture.flipY = false;
  const resolved = this.manager.resolveURL((this.path ?? "") + url);
  this.manager.itemStart(resolved);
  fetch(resolved)
    .then((response) => response.blob())
    .then((blob) => createImageBitmap(blob, { imageOrientation: "flipY" }))
    .then(
      (bitmap) => {
        texture.image = bitmap;
        texture.needsUpdate = true;
        onLoad?.(texture);
        this.manager.itemEnd(resolved);
      },
      (error) => {
        onError?.(error);
        this.manager.itemError(resolved);
        this.manager.itemEnd(resolved);
      },
    );
  return texture;
}

function loadImageCanvas(
  this: THREE.ImageLoader,
  url: string,
  onLoad?: (image: OffscreenCanvas) => void,
  _onProgress?: unknown,
  onError?: (error: unknown) => void,
) {
  const resolved = this.manager.resolveURL((this.path ?? "") + url);
  this.manager.itemStart(resolved);
  fetch(resolved)
    .then((response) => response.blob())
    .then((blob) => createImageBitmap(blob))
    .then(
      (bitmap) => {
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
        bitmap.close();
        onLoad?.(canvas);
        this.manager.itemEnd(resolved);
      },
      (error) => {
        onError?.(error);
        this.manager.itemError(resolved);
        this.manager.itemEnd(resolved);
      },
    );
}

class WorkerXMLParser {
  parseFromString(text: string, type: Parameters<WorkerDOMParser["parseFromString"]>[1]) {
    // "<m:tex2coord" -> "<tex2coord", linkedom has no namespaces
    return new WorkerDOMParser().parseFromString(text.replace(/<(\/?)[\w.-]+:/g, "<$1"), type);
  }
}

function withWorkerDom<T>(parse: () => T): T {
  if (typeof document !== "undefined") return parse();

  // only kept to put back on the prototype, never called unbound
  // oxlint-disable-next-line typescript/unbound-method
  const load = THREE.TextureLoader.prototype.load;
  // oxlint-disable-next-line typescript/unbound-method
  const loadImage = THREE.ImageLoader.prototype.load;
  // loads into an ImageBitmap texture, which the typings don't allow for
  Object.assign(THREE.TextureLoader.prototype, { load: loadTextureBitmap });
  Object.assign(THREE.ImageLoader.prototype, { load: loadImageCanvas });
  Object.assign(globalThis, { DOMParser: WorkerXMLParser });
  try {
    return parse();
  } finally {
    THREE.TextureLoader.prototype.load = load;
    THREE.ImageLoader.prototype.load = loadImage;
    Reflect.deleteProperty(globalThis, "DOMParser");
  }
}

function fromZUp(object: THREE.Object3D): THREE.Group {
  const group = new THREE.Group();
  group.rotation.x = -Math.PI / 2;
  group.add(object);
  return group;
}

function toPoints(geometry: THREE.BufferGeometry): THREE.Points {
  return new THREE.Points(
    geometry,
    new THREE.PointsMaterial({
      size: 2,
      sizeAttenuation: false,
      vertexColors: geometry.hasAttribute("color"),
    }),
  );
}

class threejsHandler implements FormatHandler {
  public readonly name = "threejs";
  public supportedFormats = [
    Formats.GLB.builder("glb").fromTo(),
    Formats.GLTF.builder("gltf").from(), // doesnt export in a worker
    Formats.OBJ.builder("obj").fromTo(),
    Formats.STL.builder("stl").fromTo(),
    Formats.PLY.builder("ply").fromTo(),
    Formats.FBX.builder("fbx").from(),
    Formats.DAE.builder("dae").from(),
    Formats.THREEMF.builder("3mf").from(),
    Formats.USDZ.builder("usdz").from(),
    Formats.USDA.builder("usda").from(),
    Formats.USDC.builder("usdc").from(),
    Formats.USD.builder("usd").from(),
    Formats.VRML.builder("vrml").from(),
    Formats.THREEDS.builder("3ds").from(),
    Formats.AMF.builder("amf").from(),
    Formats.KMZ.builder("kmz").from(),
    Formats.VOX.builder("vox").from(),
    Formats.MD2.builder("md2").from(),
    Formats.PCD.builder("pcd").from(),
    Formats.XYZ.builder("xyz").from(),
    Formats.PNG.builder("png").options({ width: true, height: true }).to(),
    Formats.JPEG.builder("jpeg").options({ width: true, height: true }).to(),
    Formats.WEBP.builder("webp").options({ width: true, height: true }).to(),
  ];
  public ready = false;

  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 4096);
  private canvas?: OffscreenCanvas;
  private renderer?: THREE.WebGLRenderer;

  async init() {
    this.canvas = new OffscreenCanvas(960, 540);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas });
    this.renderer.setSize(960, 540, false);

    this.scene.background = new THREE.Color(0x424242);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.5));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(1, 1, 1);
    this.camera.add(light);
    this.scene.add(this.camera);

    this.ready = true;
  }

  async loadModel(bytes: Uint8Array, format: string) {
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) =>
      url.startsWith("data:") || url.startsWith("blob:") ? url : "data:,",
    );

    const model = await this.parseModel(bytes, format, manager);

    const idle = new Promise<void>((resolve) => (manager.onLoad = () => resolve()));
    manager.itemStart("idle");
    manager.itemEnd("idle");
    await idle;

    // remove bad textures
    model.object.traverse((child) => {
      if (!(child instanceof THREE.Mesh || child instanceof THREE.Points)) return;
      for (const material of [child.material].flat()) {
        for (const [key, value] of Object.entries(material)) {
          if (value instanceof THREE.Texture && !value.image?.width)
            Reflect.set(material, key, null);
        }
      }
    });

    return model;
  }

  async parseModel(
    bytes: Uint8Array,
    format: string,
    manager: THREE.LoadingManager,
  ): Promise<{ object: THREE.Object3D; animations: THREE.AnimationClip[] }> {
    const buffer = bytes.slice().buffer;
    const meshMaterial = new THREE.MeshStandardMaterial({
      color: 0xb0b0b0,
      side: THREE.DoubleSide,
    });

    switch (format) {
      case "glb":
      case "gltf": {
        const gltf = await new GLTFLoader(manager).parseAsync(buffer, "");
        return { object: gltf.scene, animations: gltf.animations };
      }
      case "obj":
        return {
          object: new OBJLoader(manager).parse(new TextDecoder().decode(bytes)),
          animations: [],
        };
      case "stl": {
        const geometry = new STLLoader(manager).parse(buffer);
        if (geometry.hasAttribute("color")) meshMaterial.vertexColors = true;
        return { object: fromZUp(new THREE.Mesh(geometry, meshMaterial)), animations: [] };
      }
      case "ply": {
        const geometry = new PLYLoader(manager).parse(buffer);
        const hasColors = geometry.hasAttribute("color");
        if (!geometry.index) {
          return { object: toPoints(geometry), animations: [] };
        }
        if (!geometry.hasAttribute("normal")) geometry.computeVertexNormals();
        meshMaterial.vertexColors = hasColors;
        return { object: new THREE.Mesh(geometry, meshMaterial), animations: [] };
      }
      case "fbx": {
        const group = withWorkerDom(() => new FBXLoader(manager).parse(buffer, ""));
        return { object: group, animations: group.animations };
      }
      case "dae": {
        const collada = withWorkerDom(() =>
          new ColladaLoader(manager).parse(new TextDecoder().decode(bytes), ""),
        );
        if (!collada) throw new Error("Failed to parse COLLADA file.");
        return { object: collada.scene, animations: collada.scene.animations };
      }
      case "3mf": {
        // 3mf is z-up, three is y-up
        const group = withWorkerDom(() => new ThreeMFLoader(manager).parse(buffer));
        group.rotation.x = -Math.PI / 2;
        return { object: group, animations: [] };
      }
      case "usdz":
      case "usda":
      case "usdc":
      case "usd": {
        const group = withWorkerDom(() => new USDLoader(manager).parse(buffer, ""));
        return { object: group, animations: group.animations };
      }
      case "vrml": {
        const scene = withWorkerDom(() => new VRMLLoader(manager).parse(decode(bytes), ""));
        const skies: THREE.Object3D[] = [];
        scene.traverse((child) => {
          if (child.renderOrder === -Infinity) skies.push(child);
        });
        for (const sky of skies) sky.removeFromParent();
        return { object: scene, animations: [] };
      }
      case "3ds": {
        const group = withWorkerDom(() => new TDSLoader(manager).parse(buffer, ""));
        return { object: fromZUp(group), animations: [] };
      }
      case "amf": {
        const group = withWorkerDom(() => new AMFLoader(manager).parse(buffer));
        return { object: fromZUp(group), animations: [] };
      }
      case "kmz": {
        const { scene } = withWorkerDom(() => new KMZLoader(manager).parse(buffer));
        if (!scene.children.length) throw new Error("This KMZ file has no 3D model in it.");
        return { object: scene, animations: [] };
      }
      case "vox":
        return { object: new VOXLoader(manager).parse(buffer).scene, animations: [] };
      case "md2": {
        const geometry = new MD2Loader(manager).parse(buffer);
        return { object: new THREE.Mesh(geometry, meshMaterial), animations: [] };
      }
      case "pcd": {
        const points = new PCDLoader(manager).parse(buffer);
        return { object: toPoints(points.geometry), animations: [] };
      }
      case "xyz": {
        const geometry = new XYZLoader(manager).parse(decode(bytes), () => {});
        if (!(geometry instanceof THREE.BufferGeometry)) throw new Error("Invalid XYZ file.");
        return { object: toPoints(geometry), animations: [] };
      }
      default:
        throw new TypeError(`Unsupported input format: ${format}`);
    }
  }

  async exportModel(
    object: THREE.Object3D,
    animations: THREE.AnimationClip[],
    format: string,
  ): Promise<Uint8Array<ArrayBuffer>> {
    object.updateMatrixWorld(true);

    switch (format) {
      case "glb": {
        const result = await new GLTFExporter().parseAsync(object, { binary: true, animations });
        if (!(result instanceof ArrayBuffer)) throw new Error("GLTFExporter didn't produce a GLB.");
        return new Uint8Array(result);
      }
      case "obj":
        return new TextEncoder().encode(new OBJExporter().parse(object));
      case "stl": {
        // back to z-up
        const group = new THREE.Group();
        group.rotation.x = Math.PI / 2;
        group.add(object);
        group.updateMatrixWorld(true);
        const result = new STLExporter().parse(group, { binary: true });
        group.remove(object);
        if (result.byteLength <= 84)
          throw new Error("STL needs surfaces, and this model has none.");
        return new Uint8Array(result.buffer, result.byteOffset, result.byteLength);
      }
      case "ply": {
        const result = await new Promise<ArrayBuffer>((resolve, reject) => {
          const sync = new PLYExporter().parse(object, (data) => resolve(data), { binary: true });
          if (sync === null) reject(new Error("PLYExporter couldn't export this model."));
        });
        return new Uint8Array(result);
      }
      default:
        throw new TypeError(`Unsupported output format: ${format}`);
    }
  }

  async render(
    object: THREE.Object3D,
    mime: string,
    options: ConvertOptions = {},
  ): Promise<Uint8Array<ArrayBuffer>> {
    if (!this.canvas || !this.renderer) throw new InitializationError("Handler not initialized.");

    const { width, height } = resolveSize(960, 540, options);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;

    this.scene.add(object);
    object.updateMatrixWorld(true);

    const sphere = new THREE.Box3().setFromObject(object).getBoundingSphere(new THREE.Sphere());
    const radius = sphere.radius || 1;
    // fit the narrower of the two fields of view
    const halfFov = Math.atan(
      Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * Math.min(1, this.camera.aspect),
    );
    const distance = radius / Math.sin(halfFov);
    this.camera.position
      .copy(sphere.center)
      .add(new THREE.Vector3(1, 0.8, 1.5).normalize().multiplyScalar(distance));
    this.camera.near = distance / 100;
    this.camera.far = distance * 100;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(sphere.center);

    this.renderer.render(this.scene, this.camera);
    this.scene.remove(object);

    const rendered = await this.canvas.convertToBlob({ type: mime });
    return rendered.bytes();
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    if (!this.ready) throw new InitializationError("Handler not initialized.");

    const outputFiles: FileData[] = [];

    for (const inputFile of inputFiles) {
      const { object, animations } = await this.loadModel(inputFile.bytes, inputFormat.internal);

      const bytes = ["png", "jpeg", "webp"].includes(outputFormat.internal)
        ? await this.render(object, outputFormat.mime, ctx?.options)
        : await this.exportModel(object, animations, outputFormat.internal);

      const name = changeExt(inputFile.name, outputFormat.extension);
      outputFiles.push({ bytes, name });
    }

    return outputFiles;
  }
}

export default threejsHandler;
