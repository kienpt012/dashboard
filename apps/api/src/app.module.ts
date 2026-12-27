import { TargetLinksController } from './target-links';
import { ForecastController } from './forecast/controller';
import { ForecastService } from './forecast/service';
import { ReportRevisionsController } from './report-revisions';
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { DocRefInterceptor } from './doc-ref.interceptor';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { PrismaService } from './prisma.service';
import { AuthController, JwtStrategy } from './auth';
import { DepartmentsController } from './departments';
import { UsersController } from './users';
import { TargetsController } from './targets';
import { DashboardController } from './dashboard';
import { ImportController } from './import';
import { RolesGuard } from './common';
import { PublicController } from './public';
import { IdentityRelayController } from './identity-relay';
import { ProceduresController } from './procedures';
import { ProcedureFormsController } from './procedure-forms';
import { procedureFormRegistryProvider, procedureFormStateProvider, ProcedureReviewController } from './procedure-review';
import { ProcedureReportReviewController, ProcedureReportsController } from './procedure-reports';
import { DemandCounter, ProcedureDemandController } from './procedure-demand';
import { ProcedureStore } from './procedure-store';
import { ProcedureWardController } from './procedure-ward-review';
import { SettingsController } from './settings';
import { ExportsController } from './exports';
import { requireJwtSecret } from './environment';
import { FeedbackController, PublicFeedbackController } from './feedback';
import { FeedbackAi } from './feedback-ai';
import { AuditLogsController } from './audit-logs';
import { RateLimitService } from './rate-limit';
import { HealthController } from './health';
import { FeedbackMailOutboxWorker, MailService } from './mail';
import { SmsService } from './sms';
import { PasswordResetDeliveryRegistry } from './password-reset-delivery';
import { DocumentsController } from './documents';
import { VerificationController } from './verification';
import { CandidateSheetController } from './candidate-sheet';
import { CandidatesController } from './candidates';
import { CopilotController } from './copilot';
import { ChatbotProxyController } from './chatbot-proxy';
import { ExtractionWorker } from './extraction-worker';
import { OllamaService } from './ollama';
import { LocalityController } from './locality';
import { SetupController } from './setup';
import { FrameworksController } from './frameworks';
import { DatasetsController } from './datasets';
import { ConnectorsController } from './connectors/controller';
import { ConnectorWorker } from './connectors/worker';
import { ProcedureUpdateWorker } from './procedure-updates/worker';
import { DossierController } from './dossier';
import { SourceAnchorController, SourceLocatorService } from './source-anchor';
import { NotificationsController } from './notifications';
import { IocController } from './ioc';
import { BugReportsController } from './bug-reports';
import { AccountabilityWorker } from './accountability-worker';
import { PublicScheduleController, ScheduleController } from './schedule';
import { WorkspaceController } from './workspace';
import { DeskNotesController } from './workspace-desk-notes';
import { DeskBriefingController } from './workspace-desk-briefing';
import { WorkAppsController } from './workspace-desk-apps';
import { DirectivesController } from './directives';
import {
  PublicDashboardAdminController,
  PublicDashboardPublicController,
  PublicDashboardService,
} from './public-dashboard';

@Module({
  imports: [
    // .env.connectors (tuỳ chọn) chứa bí mật của tài khoản kết nối CONNECTOR_<MÃ>_*, tách khỏi .env chính.
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '.env.connectors'] }),
    PassportModule,
    JwtModule.registerAsync({
      global: true,
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: requireJwtSecret(config.get<string>('JWT_SECRET')),
        signOptions: { expiresIn: '8h' },
      }),
    }),
  ],
  controllers: [
    HealthController,
    PublicController,
    ProceduresController,
    ProcedureFormsController,
    ProcedureReviewController,
    ProcedureWardController,
    ProcedureReportsController,
    ProcedureReportReviewController,
    ProcedureDemandController,
    IdentityRelayController,
    PublicDashboardPublicController,
    PublicFeedbackController,
    AuthController,
    DepartmentsController,
    UsersController,
    TargetsController,
    DashboardController,
    ImportController,
    ExportsController,
    SettingsController,
    FeedbackController,
    AuditLogsController,
    DocumentsController,
    CandidatesController,
    CandidateSheetController,
    VerificationController,
    CopilotController,
    ChatbotProxyController,
    PublicDashboardAdminController,
    LocalityController,
    SetupController,
    FrameworksController,
    DatasetsController,
    ConnectorsController,
    DossierController,
    SourceAnchorController,
    NotificationsController,
    IocController,
    BugReportsController,
    WorkspaceController,
    ScheduleController,
    PublicScheduleController,
    DeskNotesController, DeskBriefingController, WorkAppsController,
    DirectivesController,
    TargetLinksController,
    ReportRevisionsController,
    ForecastController,
  ],
  providers: [
    FeedbackAi,
    { provide: APP_INTERCEPTOR, useClass: DocRefInterceptor },
    PasswordResetDeliveryRegistry,
    PrismaService,
    ForecastService,
    JwtStrategy,
    RolesGuard,
    RateLimitService,
    MailService,
    SmsService,
    FeedbackMailOutboxWorker,
    OllamaService,
    ExtractionWorker,
    PublicDashboardService,
    AccountabilityWorker,
    ConnectorWorker,
    ProcedureUpdateWorker,
    ProcedureStore,
    DemandCounter,
    procedureFormStateProvider,
    procedureFormRegistryProvider,
    SourceLocatorService,
  ],
})
export class AppModule {}
