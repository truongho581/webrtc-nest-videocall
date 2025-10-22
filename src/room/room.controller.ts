import { Body, Controller, Get, Post, BadRequestException } from '@nestjs/common';
import { RoomService } from './room.service';

@Controller('rooms')
export class RoomController {
  constructor(private readonly roomService: RoomService) {}

  @Get()
  async getAllRooms() {
    return this.roomService.getAllRooms(); // JSON thô
  }

  @Get('pretty')
  async getPrettyRooms(): Promise<string> {
    const rooms = await this.roomService.getAllRooms();
    return `<pre>${JSON.stringify(rooms, null, 2)}</pre>`;
  }

  @Post()
  async createRoom(@Body() body: { roomId: string; password: string }) {
    const { roomId, password } = body;
    try {
      const room = await this.roomService.createRoom(roomId, password);
      return {
        success: true,
        adminCode: room.adminCode,
        userCode: room.userCode // 👈 Thêm dòng này
      };
    } catch (error) {
      throw new BadRequestException(error.message || 'Tạo phòng thất bại');
    }
  }


  @Post('join')
  async joinRoom(@Body() body: { roomId: string; password: string }) {
    try {
      await this.roomService.verifyRoom(body.roomId, body.password);
      return { success: true, message: 'Password correct. Waiting for approval.' };
    } catch (error) {
      throw new BadRequestException(error.message || 'Lỗi xác thực');
    }
  }
}
