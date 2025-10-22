import { Module } from '@nestjs/common';
import { WsGateway } from './ws/ws.gateway';
import { AudioModule } from '../audio/audio.module';
import { MediasoupModule } from '../mediasoup/mediasoup.module';
import { RoomModule } from '../room/room.module';
@Module({
  imports: [AudioModule, MediasoupModule, RoomModule], 
  providers: [WsGateway],
  
})
export class SignalingModule {}
