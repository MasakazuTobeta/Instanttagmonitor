import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SOURCE_REVISION = '83bc2dd3b19f9a422b9dbe267ed0175806b34b26';
const OPENCV_REVISION = '0654a42e19215ef25b1d367d822f3c630447e7c7';
const root = path.resolve('.cache/squaretag');
const output = path.resolve('public/vendor/squaretag');
const source = path.join(root, `aruco3-${SOURCE_REVISION}`);
const opencv = path.join(root, `opencv-${OPENCV_REVISION}`);
const prefix = path.join(root, 'opencv-install');
const jobs = process.env.SQUARETAG_JOBS || '8';
function run(command, args) {
  execFileSync(command, args, { stdio: 'inherit' });
}
async function download(url, archive, destination) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed: ${response.status} ${url}`);
  writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
  mkdirSync(destination, { recursive: true });
  run('tar', ['-xzf', archive, '--strip-components=1', '-C', destination]);
}

async function main() {
  run('emcc', ['--version']);
  mkdirSync(root, { recursive: true });
  if (process.env.SQUARETAG_GIT_DIR) {
    // Archive the pinned tree so local edits cannot leak into the binary.
    const archive = path.join(root, 'source.tar');
    run('git', ['-C', process.env.SQUARETAG_GIT_DIR, 'archive', '-o', archive, SOURCE_REVISION]);
    mkdirSync(source, { recursive: true });
    run('tar', ['-xf', archive, '-C', source]);
  } else if (!existsSync(path.join(source, 'cpu/cpu_detector.cpp'))) {
    await download(`https://codeload.github.com/MasakazuTobeta/ArUco3-CUDA/tar.gz/${SOURCE_REVISION}`,
      path.join(root, 'source.tar.gz'), source);
  }
  if (!existsSync(path.join(opencv, 'CMakeLists.txt'))) {
    await download(`https://codeload.github.com/opencv/opencv/tar.gz/${OPENCV_REVISION}`,
      path.join(root, 'opencv.tar.gz'), opencv);
  }
  run('emcmake', ['cmake', '-S', opencv, '-B', path.join(root, 'opencv-build'), '-G', 'Ninja',
    '-DCMAKE_BUILD_TYPE=Release', `-DCMAKE_INSTALL_PREFIX=${prefix}`,
    '-DBUILD_LIST=core,imgproc,calib3d,objdetect', '-DBUILD_opencv_objdetect=ON', '-DBUILD_SHARED_LIBS=OFF',
    ...['TESTS', 'PERF_TESTS', 'EXAMPLES', 'opencv_apps', 'JAVA', 'opencv_python3'].map(option => `-DBUILD_${option}=OFF`),
    ...['IPP', 'OPENCL', 'OPENEXR', 'ITT', 'TBB', 'PTHREADS_PF', 'QUIRC', 'PROTOBUF', 'ADE', 'JPEG', 'PNG', 'TIFF', 'WEBP', 'JASPER', 'AVIF', 'OPENJPEG', 'JPEGXL', 'FFMPEG', 'GSTREAMER', 'LAPACK'].map(option => `-DWITH_${option}=OFF`),
    '-DOPENCV_DISABLE_THREAD_SUPPORT=ON',
    '-DCMAKE_CXX_FLAGS=-msimd128 -fexceptions -sDISABLE_EXCEPTION_CATCHING=0',
    '-DCMAKE_C_FLAGS=-msimd128 -fexceptions -sDISABLE_EXCEPTION_CATCHING=0']);
  run('cmake', ['--build', path.join(root, 'opencv-build'), '-j', jobs]);
  run('cmake', ['--install', path.join(root, 'opencv-build')]);
  const build = path.join(root, 'runtime-build');
  run('emcmake', ['cmake', '-S', path.resolve('src/native/squaretag'), '-B', build, '-G', 'Ninja',
    `-DSQUARE_TAG_SOURCE=${source}`, `-DOpenCV_DIR=${prefix}/lib/cmake/opencv4`,
    '-DCMAKE_CXX_FLAGS=-msimd128 -fexceptions -sDISABLE_EXCEPTION_CATCHING=0']);
  run('cmake', ['--build', build, '--target', 'square_tag_wasm', '-j', jobs]);
  mkdirSync(output, { recursive: true });
  for (const name of ['square_tag_wasm.js', 'square_tag_wasm.wasm']) {
    copyFileSync(path.join(build, name), path.join(output, name));
    chmodSync(path.join(output, name), 0o644);
  }
  copyFileSync(path.join(source, 'LICENSE'), path.join(output, 'LICENSE'));
  copyFileSync(path.join(source, 'NOTICE'), path.join(output, 'NOTICE'));
  copyFileSync(path.join(opencv, 'LICENSE'), path.join(output, 'OpenCV-LICENSE'));
  copyFileSync(path.join(opencv, '3rdparty/zlib/LICENSE'), path.join(output, 'zlib-LICENSE'));
  writeFileSync(path.join(output, 'revision.json'), JSON.stringify({ source: SOURCE_REVISION, opencv: OPENCV_REVISION, emscripten: execFileSync('emcc', ['--version'], { encoding: 'utf8' }).split('\n')[0], flags: ['-O3', '-msimd128', '-fexceptions', '-sDISABLE_EXCEPTION_CATCHING=0'], threads: 1 }, null, 2) + '\n');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
