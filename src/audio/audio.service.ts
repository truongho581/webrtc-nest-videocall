
import { Injectable, Logger } from '@nestjs/common';
import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
const ffmpegInstaller = require('@ffmpeg-installer/ffmpeg');

@Injectable()
export class AudioService {
  private logger = new Logger(AudioService.name);
  private clients: Map<string, { room: string; send: (data: Buffer) => void }> = new Map();

  handleNewClient(socketId: string, room: string, sendCallback: (data: Buffer) => void) {
    this.logger.log(`📥 New audio client: ${socketId} in room: ${room}`);
    this.clients.set(socketId, { room, send: sendCallback });
  }

  removeClient(socketId: string) {
    this.clients.delete(socketId);
    this.logger.log(`❌ Remove audio client: ${socketId}`);
  }

  createFfmpegProcess(onData: (data: Buffer) => void): ChildProcessWithoutNullStreams | null {
    try {
      const ffmpegPath = ffmpegInstaller.path;
      this.logger.log(`🎵 Using FFmpeg from: ${ffmpegPath}`);
      
      const ffmpeg = spawn(ffmpegPath, [
        '-f', 's16le',
        '-ar', '48000',
        '-ac', '1',
        '-i', 'pipe:0',
      //  '-filter:a', 'asetrate=64000,atempo=0.75,aresample=48000',
        '-filter:a', 'volume=1',
        '-f', 's16le',
        '-ar', '48000',
        'pipe:1'
      ]);

      ffmpeg.stderr.on('data', (data) => {
        this.logger.debug(`FFmpeg stderr: ${data}`);
      });

      ffmpeg.on('close', (code) => {
        this.logger.log(`FFmpeg exited with code ${code}`);
      });

      ffmpeg.on('error', (error) => {
        this.logger.error(`FFmpeg error: ${error.message}`);
      });

      ffmpeg.stdout.on('data', (chunk: Buffer) => {
        onData(chunk);
      });

      return ffmpeg;
    } catch (error) {
      this.logger.error(`Failed to create FFmpeg process: ${error.message}`);
      this.logger.warn('Audio processing will be disabled. Please install FFmpeg to enable audio features.');
      return null;
    }
  }

  broadcast(fromSocketId: string, data: Buffer) {
    const fromClient = this.clients.get(fromSocketId);
    if (!fromClient) return;
    const fromRoom = fromClient.room;

    for (const [id, client] of this.clients.entries()) {
      if (id !== fromSocketId && client.room === fromRoom) {
        client.send(data);
      }
    }
  }
}
