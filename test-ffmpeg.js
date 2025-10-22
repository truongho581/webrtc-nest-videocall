// Test script to verify FFmpeg installation
const ffmpegInstaller = require('@ffmpeg-installer/ffmpeg');

console.log('FFmpeg path:', ffmpegInstaller.path);

const { spawn } = require('child_process');

// Test if FFmpeg works
const ffmpeg = spawn(ffmpegInstaller.path, ['-version']);

ffmpeg.stdout.on('data', (data) => {
  console.log('FFmpeg version info:', data.toString());
});

ffmpeg.stderr.on('data', (data) => {
  console.log('FFmpeg stderr:', data.toString());
});

ffmpeg.on('close', (code) => {
  console.log(`FFmpeg test exited with code: ${code}`);
  if (code === 0) {
    console.log('✅ FFmpeg is working correctly!');
  } else {
    console.log('❌ FFmpeg test failed');
  }
  process.exit(code);
});

ffmpeg.on('error', (error) => {
  console.error('❌ FFmpeg error:', error);
  process.exit(1);
}); 