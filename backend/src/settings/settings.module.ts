import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditLogModule } from '../audit-logs/audit-log.module.js';
import { UserSession, UserSessionSchema } from '../auth/schemas/user-session.schema.js';
import { MailModule } from '../mail/mail.module.js';
import { User, UserSchema } from '../users/schemas/user.schema.js';
import { SystemSetting, SystemSettingSchema } from './schemas/system-setting.schema.js';
import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SystemSetting.name, schema: SystemSettingSchema },
      { name: User.name, schema: UserSchema },
      { name: UserSession.name, schema: UserSessionSchema },
    ]),
    AuditLogModule,
    MailModule,
  ],
  controllers: [SettingsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
