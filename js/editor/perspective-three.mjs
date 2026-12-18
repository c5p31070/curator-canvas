// 図面由来の立体データをThree.jsへ渡し、素材・照明・柔らかい影・作品画像を描画します。
import * as THREE from '../vendor/three/three.module.js';

const CM = .01;
const FOV = 50;
const states = new WeakMap();
const vector = values => new THREE.Vector3(...values).multiplyScalar(CM);
const sameColor = (a, b) => a.every((value, i) => Math.abs(value - b[i]) < .0001);

// 元の図面座標はcmのまま保持し、描画用のコピーだけをmへ変換します。
export function geometryFromPlan(data, stride = 10, uvTransform = null) {
    const positions = [], normals = [], colors = [], uvs = [], alpha = [];
    for (let i = 0; i < data.length; i += stride) {
        positions.push(data[i] * CM, data[i + 1] * CM, data[i + 2] * CM);
        normals.push(...data.slice(i + 3, i + 6));
        const color = new THREE.Color(data[i + 6], data[i + 7], data[i + 8]).convertSRGBToLinear();
        colors.push(color.r, color.g, color.b);
        alpha.push(data[i + 9]);
        if (stride === 12) uvs.push(...(uvTransform ? uvTransform(data[i + 10], data[i + 11]) : data.slice(i + 10, i + 12)));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setAttribute('alpha', new THREE.Float32BufferAttribute(alpha, 1));
    if (uvs.length) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.computeBoundingSphere();
    return geometry;
}

export function artworkImageUV(u, v, face) {
    const turns = ((Math.round((face.rotation || 0) / 90) % 4) + 4) % 4;
    const sourceAspect = face.image.naturalWidth / face.image.naturalHeight;
    const ratio = (turns % 2 ? 1 / sourceAspect : sourceAspect) / face.aspect;
    u = (u - .5) * Math.max(1, 1 / ratio) + .5;
    v = (v - .5) * Math.max(1, ratio) + .5;
    if (turns === 1) return [v, 1 - u];
    if (turns === 2) return [1 - u, 1 - v];
    if (turns === 3) return [1 - v, u];
    return [u, v];
}

export function updatePerspectiveCamera(camera, position, direction, eyeHeight, pitch, width, height) {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    camera.position.set(position.x * CM, eyeHeight * CM, position.z * CM);
    camera.lookAt(camera.position.x + direction.x * Math.cos(pitch), camera.position.y + Math.sin(pitch),
        camera.position.z + direction.z * Math.cos(pitch));
    camera.updateMatrixWorld();
}

function feltTexture() {
    const size = 128, pixels = new Uint8Array(size * size * 4);
    let seed = 1977;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < size * size; i++) {
        const shade = .88 + random() * .24;
        pixels.set([Math.round(61 * shade), Math.round(39 * shade), Math.round(29 * shade), 255], i * 4);
    }
    const texture = new THREE.DataTexture(pixels, size, size);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return texture;
}

// 両面の壁でも影の判定位置をライト側へ寄せ、作品内照射の固定楕円も面上に描きます。
const galleryDirection = new THREE.Vector3(-.36, 1, .24).normalize();
function applyFixedPatches(material, patches, shadowSources, general) {
    material.onBeforeCompile = shader => {
        let shadowChunk = THREE.ShaderChunk.shadowmap_vertex;
        if (general) {
            shader.uniforms.galleryDirection = { value: galleryDirection };
            shader.vertexShader = 'uniform vec3 galleryDirection;\n' + shader.vertexShader;
            shadowChunk = shadowChunk.replace('shadowWorldNormal * directionalLightShadows[ i ].shadowNormalBias',
                'shadowWorldNormal * sign(dot(shadowWorldNormal, galleryDirection)) * directionalLightShadows[ i ].shadowNormalBias');
        }
        if (shadowSources.length) {
            shader.uniforms.galleryShadowSources = { value: shadowSources };
            shader.vertexShader = `uniform vec3 galleryShadowSources[${shadowSources.length}];\n` + shader.vertexShader;
            shadowChunk = shadowChunk.replace(
                'shadowWorldPosition.xyz += shadowWorldNormal * spotLightShadows[ i ].shadowNormalBias;',
                `shadowWorldPosition.xyz += shadowWorldNormal * (spotLightShadows[ i ].shadowNormalBias *
                    (dot(shadowWorldNormal, galleryShadowSources[ i ] - worldPosition.xyz) < 0.0 ? -1.0 : 1.0));`);
        }
        if (general || shadowSources.length) shader.vertexShader = shader.vertexShader.replace('#include <shadowmap_vertex>', shadowChunk);
        if (!patches.length) return;
        shader.vertexShader = 'varying vec3 galleryPosition; varying vec3 galleryNormal;\n' + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace('#include <worldpos_vertex>',
            '#include <worldpos_vertex>\ngalleryPosition=(modelMatrix*vec4(transformed,1.0)).xyz; galleryNormal=normalize(mat3(modelMatrix)*objectNormal);');
        let uniforms = 'varying vec3 galleryPosition; varying vec3 galleryNormal;\n', lighting = '';
        patches.forEach((patch, i) => {
            uniforms += `uniform vec3 galleryCenter${i}, galleryLong${i}, galleryAcross${i}, galleryNormal${i}; uniform vec3 gallerySize${i};\n`;
            for (const [name, value] of [['Center', vector(patch.center)], ['Long', new THREE.Vector3(...patch.long)],
                ['Across', new THREE.Vector3(...patch.across)], ['Normal', new THREE.Vector3(...patch.normal)], ['Size', vector(patch.size)]]) {
                shader.uniforms[`gallery${name}${i}`] = { value };
            }
            lighting += `{vec3 delta=galleryPosition-galleryCenter${i};
                if(abs(dot(normalize(galleryNormal),galleryNormal${i}))>.995 && abs(dot(delta,galleryNormal${i}))<=gallerySize${i}.z){
                    vec2 ellipse=vec2(dot(delta,galleryLong${i})/gallerySize${i}.x,dot(delta,galleryAcross${i})/gallerySize${i}.y);
                    totalEmissiveRadiance+=diffuseColor.rgb*vec3(.63,.60,.54)*(1.0-smoothstep(0.0,1.4,length(ellipse)));
                }}\n`;
        });
        shader.fragmentShader = uniforms + shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + lighting);
    };
    material.customProgramCacheKey = () => `gallery-shadows-${shadowSources.length}-patches-${patches.length}`;
}

function shadowMaterial() {
    return new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        vertexShader: `attribute float alpha;
            varying float opacity;
            void main(){
                opacity=alpha;
                gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
            }`,
        fragmentShader: `varying float opacity;
            void main(){
                gl_FragColor=vec4(.025,.02,.015,opacity*.7);
                #include <tonemapping_fragment>
                #include <colorspace_fragment>
            }`
    });
}

function numberTexture(number, markBottom, background = null) {
    const surface=document.createElement('canvas');
    surface.width=Math.round(String(number).length*.62*200);surface.height=200;
    const ctx=surface.getContext('2d');
    if(background){ctx.fillStyle=background;ctx.fillRect(0,0,surface.width,surface.height);}
    ctx.font='500 160px "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.strokeStyle='rgba(248,247,242,.9)';ctx.lineWidth=6;ctx.lineJoin='round';
    ctx.strokeText(String(number),surface.width/2,94);
    ctx.fillStyle='#20272b';ctx.fillText(String(number),surface.width/2,94);
    if(markBottom)ctx.fillRect(surface.width*.15,176,surface.width*.7,4);
    const texture=new THREE.CanvasTexture(surface);texture.colorSpace=THREE.SRGBColorSpace;
    return texture;
}

// 公募展の天井光。図面全体を影の計算範囲に収め、視点移動中も影の位置を固定する。
function addGalleryLighting(scene, data, shadowLights) {
    const width = data.widthCm * CM, depth = data.depthCm * CM, height = data.ceilingCm * CM;
    const center = new THREE.Vector3(width / 2, height / 2, depth / 2);
    const distance = Math.hypot(width, height, depth) + 1;
    const key = new THREE.DirectionalLight('#fff5e6', 1.85);
    key.target.position.copy(center);
    key.position.copy(galleryDirection).multiplyScalar(distance).add(center);
    key.castShadow = true;
    const camera = key.shadow.camera;
    camera.position.copy(key.position);
    camera.lookAt(center);
    camera.updateMatrixWorld();
    const bounds = new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(width, height, depth))
        .applyMatrix4(camera.matrixWorldInverse).expandByScalar(.25);
    Object.assign(camera, {
        left: bounds.min.x, right: bounds.max.x, bottom: bounds.min.y, top: bounds.max.y,
        near: -bounds.max.z, far: -bounds.min.z
    });
    camera.updateProjectionMatrix();
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.radius = 3;
    key.shadow.bias = -.00035;
    key.shadow.normalBias = .012;
    shadowLights.push(key);
    const fill = new THREE.DirectionalLight('#e1ecff', .54);
    fill.position.set(.6, .85, -.45);
    scene.add(key, key.target, fill);
}

export function buildPerspectiveScene(data) {
    const scene = new THREE.Scene();
    const general = data.venueId === 'public' && data.generalLighting === true;
    scene.background = new THREE.Color('#17191b');
    const camera = new THREE.PerspectiveCamera(FOV, 1, .02, Math.max(80, Math.hypot(data.widthCm, data.depthCm) * CM * 2));
    const resources = new Set(), sprites = [], shadowLights = [];
    const remember = resource => { resources.add(resource); return resource; };
    const patches = data.spots.filter(spot => spot.patch?.fixed).map(spot => spot.patch);
    const shadowSources = data.spots.filter(spot => !spot.patch?.fixed).slice(0, 8).map(spot => vector(spot.position));
    const standard = settings => {
        const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .88, side: THREE.DoubleSide, ...settings });
        applyFixedPatches(material, patches, shadowSources, general);
        return remember(material);
    };
    const white = standard({ color: data.wallColor || '#eeeae4', vertexColors: false, roughness: .96 });
    const ceiling = standard({ color: '#f1f0eb', vertexColors: false, roughness: 1 });
    const floor = standard({ color: '#493028', vertexColors: false, roughness: 1 });
    if (data.venueId === 'special') {
        floor.color.set('#ffffff');
        floor.map = remember(feltTexture());
        floor.bumpMap = floor.map;
        floor.bumpScale = .001;
    }
    const materials = {
        wall: white, ceiling, floor,
        ordinary: standard({ roughness: .82 }),
        metal: standard({ roughness: .38, metalness: .48 }),
        frame: standard({ roughness: .55, metalness: .08 }),
        ink: remember(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false }))
    };
    const batches = new Map();
    const wallTriangles = new Map();
    for (const surface of data.wallSurfaces || []) {
        if (!/^#[0-9a-f]{6}$/i.test(surface.color)) continue;
        const kind = `wall:${surface.color.toLowerCase()}`;
        if (!materials[kind]) materials[kind] = standard({ color: surface.color, vertexColors: false, roughness: .96 });
        for (let offset = surface.start; offset < surface.end; offset += 30) wallTriangles.set(offset, kind);
    }
    const palette = data.colors;
    for (let i = 0; i < data.vertices.length; i += 30) {
        const triangle = data.vertices.slice(i, i + 30);
        const color = triangle.slice(6, 9);
        let kind = 'ordinary';
        if (wallTriangles.has(i)) kind = wallTriangles.get(i);
        else if (sameColor(color, palette.floor) && [1, 11, 21].every(index => Math.abs(triangle[index]) < .01)) kind = 'floor';
        else if (sameColor(color, palette.ceiling) && [1, 11, 21].every(index => Math.abs(triangle[index] - data.ceilingCm) < .01)) kind = 'ceiling';
        else if (sameColor(color, palette.wall) || sameColor(color, palette.wall.map(value => value * .86))) kind = 'wall';
        else if (sameColor(color, palette.ink)) kind = 'ink';
        else if (general && sameColor(color, palette.rail)) kind = 'rail';
        else if (sameColor(color, palette.rail) || sameColor(color, palette.caseMetal)) kind = 'metal';
        else if (sameColor(color, palette.frame) || sameColor(color, palette.frame.map(value => value * .86))) kind = 'frame';
        if (!batches.has(kind)) batches.set(kind, []);
        batches.get(kind).push(...triangle);
    }
    const addMesh = (geometry, material, shadows = true) => {
        const mesh = new THREE.Mesh(remember(geometry), material);
        mesh.castShadow = shadows;
        mesh.receiveShadow = shadows;
        scene.add(mesh);
        return mesh;
    };
    for (const [kind, vertices] of batches) {
        const geometry = geometryFromPlan(vertices);
        if (kind === 'floor') {
            const position = geometry.getAttribute('position'), uv = [];
            for (let i = 0; i < position.count; i++) uv.push(position.getX(i) * 6, position.getZ(i) * 6);
            geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        }
        const mesh = addMesh(geometry, kind === 'rail' ? materials.metal : materials[kind], kind !== 'ink');
        // 上方の光が天井で遮られたり、レールの影が床を横切ったりしないようにする。
        if (general && ['ceiling', 'rail', 'floor'].includes(kind)) mesh.castShadow = false;
    }
    const numberMaterials=new Map();
    for(const label of data.numberLabels || []) {
        if(!/^\d{1,6}$/.test(String(label.number)))continue;
        const key=`${label.number}:${Boolean(label.markBottom)}`;
        let material=numberMaterials.get(key);
        if(!material){
            const texture=remember(numberTexture(label.number,label.markBottom));
            material=remember(new THREE.MeshBasicMaterial({map:texture,transparent:true,alphaTest:.01,
                side:THREE.DoubleSide,depthWrite:false,toneMapped:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}));
            numberMaterials.set(key,material);
        }
        const c=label.b.map((value,i)=>value+label.d[i]-label.a[i]);
        const geometry=new THREE.BufferGeometry();
        geometry.setAttribute('position',new THREE.Float32BufferAttribute(
            [label.a,label.b,c,label.a,c,label.d].flatMap(point=>point.map(value=>value*CM)),3));
        geometry.setAttribute('uv',new THREE.Float32BufferAttribute([0,1,1,1,1,0,0,1,1,0,0,0],2));
        geometry.computeVertexNormals();
        const mesh=addMesh(geometry,material,false);mesh.renderOrder=3;
    }
    // 床と壁の接地影は、実際のライトの影に薄く重ねます。
    if (data.shadows.length) {
        const mesh = addMesh(geometryFromPlan(data.shadows), remember(shadowMaterial()), false);
        mesh.renderOrder = 1;
    }
    const imageTextures = new Map();
    for (const face of data.artworkImages) {
        let texture = imageTextures.get(face.source);
        if (!texture) {
            texture = remember(new THREE.Texture(face.image));
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.flipY = false;
            texture.needsUpdate = true;
            imageTextures.set(face.source, texture);
        }
        const material = standard({ map: texture, vertexColors: false, color: '#fff', roughness: .94 });
        // 画像の縦横比を保ち、余った部分は白くします。
        const previousCompile = material.onBeforeCompile;
        material.onBeforeCompile = shader => {
            previousCompile(shader);
            shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>',
                'if(all(greaterThanEqual(vMapUv,vec2(0.0))) && all(lessThanEqual(vMapUv,vec2(1.0)))){\n#include <map_fragment>\n}');
        };
        material.customProgramCacheKey = () => `gallery-image-${patches.length}-shadows-${shadowSources.length}`;
        addMesh(geometryFromPlan(face.vertices, 12, (u, v) => artworkImageUV(u, v, face)), material);
    }
    if (data.glass.length) {
        const material = remember(new THREE.MeshPhysicalMaterial({ color: '#e9f2f3', roughness: .12, metalness: 0,
            transmission: .9, thickness: .008, ior: 1.5, transparent: true, opacity: 1, depthWrite: false,
            side: THREE.DoubleSide, envMapIntensity: .45 }));
        for (let i = 0; i < data.glass.length; i += 60) {
            const geometry = geometryFromPlan(data.glass.slice(i, i + 60));
            geometry.computeBoundingBox();
            const center = geometry.boundingBox.getCenter(new THREE.Vector3());
            geometry.translate(-center.x, -center.y, -center.z);
            const mesh = addMesh(geometry, material, false);
            mesh.position.copy(center); mesh.renderOrder = 2;
        }
    }
    scene.add(new THREE.HemisphereLight('#f4f2ed', '#49372d', general ? 1.05 : .68));
    scene.add(new THREE.AmbientLight(general ? '#fffaf4' : '#fff4e4', general ? .52 : .18));
    if (general) ceiling.emissive.setRGB(.24, .23, .21);
    const fixtureMaterial = remember(new THREE.MeshStandardMaterial({ color: '#202226', roughness: .5, metalness: .4 }));
    for (const spot of data.spots) {
        const position = vector(spot.position), direction = new THREE.Vector3(...spot.direction).normalize();
        if (spot.patch?.fixed) direction.copy(vector(spot.patch.center).sub(position).normalize());
        const housing = addMesh(new THREE.CylinderGeometry(.045, .05, .14, 12), fixtureMaterial, false);
        housing.position.copy(position).addScaledVector(direction, .07);
        housing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
        if (spot.patch?.fixed) continue;
        // 作品指定は作品寸法に合わせ、それ以外も広めの光を柔らかく減衰させる。
        const coneAngle = Number.isFinite(spot.coneAngle) ? spot.coneAngle : 26 * Math.PI / 180;
        const light = new THREE.SpotLight('#fff0da', 80, 35, coneAngle, .9, 2);
        light.position.copy(position);
        light.target.position.copy(position).add(direction);
        light.castShadow = shadowLights.length < 8;
        light.shadow.mapSize.set(1024, 1024);
        light.shadow.camera.near = .1;
        light.shadow.camera.far = 35;
        light.shadow.bias = -.00015;
        light.shadow.normalBias = .006;
        light.shadow.radius = 1.5;
        scene.add(light, light.target);
        shadowLights.push(light);
    }
    // スポットライトの影の上限とは別に、会場全体で影マップを一枚だけ追加する。
    if (general) addGalleryLighting(scene, data, shadowLights);
    for (const fixture of data.fixedLights || []) {
        const position = vector(fixture.position);
        const material = remember(new THREE.MeshStandardMaterial({ color: '#eee9df', roughness: .6,
            emissive: fixture.on ? '#fff0c9' : '#000000', emissiveIntensity: fixture.on ? .8 : 0 }));
        const mesh = addMesh(new THREE.BoxGeometry(.12, .025, .12), material, false);
        mesh.position.copy(position).add(new THREE.Vector3(0, -.025, 0));
        if (fixture.on) {
            const light = new THREE.PointLight('#fff1dc', 11.5, 10, 2);
            light.position.copy(position).add(new THREE.Vector3(0, -.08, 0));
            scene.add(light);
        }
    }
    for (const label of data.sculptureLabels) {
        if (!/^\d{1,6}$/.test(String(label.number ?? ''))) continue;
        const texture = remember(numberTexture(label.number,true,'#e6e3d9'));
        const material = remember(new THREE.SpriteMaterial({ map: texture, depthTest: true, depthWrite: false, toneMapped: false }));
        const sprite = new THREE.Sprite(material); sprite.center.set(.5, 0); sprite.renderOrder = 3;
        scene.add(sprite); sprites.push({ sprite, label, aspect: texture.image.width / texture.image.height });
    }
    return {
        scene, camera, sprites, shadowLights, resources,
        dispose() {
            for (const light of shadowLights) { light.shadow.map?.dispose(); light.shadow.mapPass?.dispose(); }
            resources.forEach(resource => resource.dispose());
            scene.clear();
        }
    };
}

function environmentFor(renderer) {
    const room = new THREE.Scene(); room.background = new THREE.Color('#66615a');
    const shell = new THREE.Mesh(new THREE.BoxGeometry(12, 5, 12), new THREE.MeshBasicMaterial({ color: '#bdbab2', side: THREE.BackSide }));
    shell.position.y = 2.5; room.add(shell);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.MeshBasicMaterial({ color: '#493028', side: THREE.DoubleSide }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = .01; room.add(floor);
    for (const x of [-3, 3]) {
        const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 2.2), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.9, 2.7), side: THREE.DoubleSide }));
        panel.position.set(x, 4.8, 0); panel.rotation.x = Math.PI / 2; room.add(panel);
    }
    const generator = new THREE.PMREMGenerator(renderer);
    const environment = generator.fromScene(room, .04, .1, 30, { position: new THREE.Vector3(0, 2, 0), size: 128 });
    room.traverse(object => { object.geometry?.dispose(); object.material?.dispose(); });
    generator.dispose();
    return environment;
}

export function createPerspectiveScene(canvas, data) {
    let state = states.get(canvas);
    if (!state) {
        let renderer;
        try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true }); }
        catch { throw new Error('この端末ではパース表示に必要なWebGL 2を利用できません。'); }
        renderer.debug.onShaderError = () => { throw new Error('パースの素材を描画できませんでした。'); };
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        renderer.shadowMap.autoUpdate = false;
        state = { renderer, environment: environmentFor(renderer), current: null };
        states.set(canvas, state);
        canvas.addEventListener('webglcontextlost', event => {
            event.preventDefault();
            const dialog = canvas.closest('dialog');
            if (dialog?.open) {
                dialog.close();
                document.getElementById('perspectiveStatus').textContent = '描画が中断されました。復旧後に視点を指定し直してください。';
            }
        });
        canvas.addEventListener('webglcontextrestored', () => {
            state.environment.dispose();
            state.environment = environmentFor(renderer);
            document.getElementById('perspectiveStatus').textContent = '描画が復旧しました。視点を指定してください。';
        });
        canvas.closest('dialog')?.addEventListener('close', () => {
            state.current?.dispose(); state.current = null;
            renderer.renderLists.dispose();
        });
        if (typeof ResizeObserver !== 'undefined') {
            state.observer = new ResizeObserver(() => state.current?.redraw?.());
            state.observer.observe(canvas);
        }
        window.addEventListener('resize', () => state.current?.redraw?.());
    }
    if (state.renderer.getContext().isContextLost()) throw new Error('描画の復旧を待ってから、もう一度開いてください。');
    const built = buildPerspectiveScene(data);
    state.current?.dispose(); state.current = built;
    built.scene.environment = state.environment.texture;
    built.scene.environmentIntensity = .2;
    const renderer = state.renderer;
    const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    for (const resource of built.resources) if (resource.isTexture) resource.anisotropy = anisotropy;
    renderer.shadowMap.needsUpdate = true;
    let lastView = null;
    const render = (position, direction, eyeHeight, pitch = 0) => {
        if (state.current !== built) return;
        lastView = [{ ...position }, { ...direction }, eyeHeight, pitch];
        const bounds = canvas.getBoundingClientRect();
        if (!(bounds.width > 0 && bounds.height > 0)) return;
        const width = Math.max(1, Math.round(bounds.width)), height = Math.max(1, Math.round(bounds.height));
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        if (renderer.getPixelRatio() !== pixelRatio || canvas.width !== Math.round(width * pixelRatio) || canvas.height !== Math.round(height * pixelRatio)) {
            renderer.setPixelRatio(pixelRatio); renderer.setSize(width, height, false);
        }
        updatePerspectiveCamera(built.camera, position, direction, eyeHeight, pitch, width, height);
        for (const { sprite, label, aspect } of built.sprites) {
            const dx = position.x - label.x, dz = position.z - label.z, distance = Math.hypot(dx, dz);
            const offset = Math.min(label.radius + 1, distance * .5);
            sprite.position.set((label.x + dx / (distance || 1) * offset) * CM, (label.height + 1) * CM,
                (label.z + dz / (distance || 1) * offset) * CM);
            const depth = -sprite.position.clone().applyMatrix4(built.camera.matrixWorldInverse).z;
            sprite.visible = depth > .02;
            const labelHeight = 2 * depth * Math.tan(FOV * Math.PI / 360) * 32 / height;
            sprite.scale.set(labelHeight * aspect, labelHeight, 1);
        }
        renderer.render(built.scene, built.camera);
    };
    built.redraw = () => { if (lastView) render(...lastView); };
    return { render };
}
