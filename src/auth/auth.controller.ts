import { Controller, Post, Body, Get, Req, Res, UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthGuard } from '@nestjs/passport';
import { JwtService } from '@nestjs/jwt';
import { Response } from 'express';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly jwtService: JwtService,
  ) {}

  @Post('register')
  async register(@Body() body: { email: string; password: string }) {
    return this.authService.register(body.email, body.password);
  }

  @Post('login')
  async login(@Body() body: { email: string; password: string }) {
    return this.authService.login(body.email, body.password);
  }

  // Bắt đầu quá trình OAuth Google
  @Get('google')
  @UseGuards(AuthGuard('google'))
  googleLogin() {
    // Nest tự động redirect lên Google
  }

  // Callback sau khi Google xác thực xong
  @Get('google/redirect')
  @UseGuards(AuthGuard('google'))
  async googleRedirect(
    @Req() req,
    @Res() res: Response,
  ) {
    // req.user do GoogleStrategy.validate tạo ra
    const user    = req.user as any;
    const payload = { sub: user.googleId, email: user.email };
    const token   = this.jwtService.sign(payload);

    // Trả về HTML để client tự lưu token và redirect về login.html
    return res
      .status(200)
      .send(`
<!DOCTYPE html>
<html><head><meta charset="UTF-8"></head><body>
  <script>
    // Lưu JWT vào localStorage
    localStorage.setItem('access_token', '${token}');
    // Quay về trang login để hiển thị phần tạo/vào phòng
    window.location.href = '/login.html';
  </script>
</body></html>
    `);
  }
}
