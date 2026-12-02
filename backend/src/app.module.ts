import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { ArduinoModule } from './arduino/arduino.module.js';
import { ParentAuthModule } from './auth/parent-auth.module.js';
import { ChildrenModule } from './children/children.module.js';

@Module({
  imports: [ParentAuthModule, ChildrenModule, ArduinoModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
