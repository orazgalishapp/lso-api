import { type DynamicModule, Module } from '@nestjs/common';
import { AnalyticsController } from './modules/analytics/analytics.controller.js';
import { AnalyticsService } from './modules/analytics/analytics.service.js';
import { AdminAnalyticsService } from './modules/analytics/admin-analytics.service.js';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import type { AppConfig } from './config/config.js';
import type { CaptchaVerifier } from './common/captcha.js';
import { ClientHeaderGuard } from './common/client-header.guard.js';
import type { Clock } from './common/clock.js';
import { ErrorFilter } from './common/error.filter.js';
import { IdempotencyService } from './common/idempotency.service.js';
import { RateLimitService } from './common/rate-limit.service.js';
import { CAPTCHA_VERIFIER, CLOCK, CONFIG, DB, EMAIL_SENDER, KV, LEAD_NOTIFIER, SMS_SENDER, TELEGRAM } from './common/tokens.js';
import type { Db } from './infra/db/db.js';
import type { Kv } from './infra/kv/kv.js';
import type { LeadNotifier } from './infra/messaging/lead-notifier.js';
import type { EmailSender, SmsSender } from './infra/messaging/senders.js';
import type { TelegramClient } from './infra/telegram/telegram-client.js';
import { TelegramController } from './modules/telegram/telegram.controller.js';
import { TelegramDeskService } from './modules/telegram/telegram-desk.service.js';
import { TelegramEnterController } from './modules/telegram/telegram-enter.controller.js';
import { TelegramLoginService } from './modules/telegram/telegram-login.service.js';
import { TelegramService } from './modules/telegram/telegram.service.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthService } from './modules/auth/auth.service.js';
import { ChallengeService } from './modules/auth/challenge.service.js';
import { PasswordPolicy } from './modules/auth/password.policy.js';
import { SessionGuard } from './modules/auth/session.guard.js';
import { SessionService } from './modules/auth/session.service.js';
import { BookingsController } from './modules/bookings/bookings.controller.js';
import { BookingsService } from './modules/bookings/bookings.service.js';
import { LessonOffersController } from './modules/bookings/lesson-offers.controller.js';
import { LessonOffersService } from './modules/bookings/lesson-offers.service.js';
import { RecordingsService } from './modules/bookings/recordings.service.js';
import { LessonNotesService } from './modules/bookings/lesson-notes.service.js';
import { LessonPlansController } from './modules/bookings/lesson-plans.controller.js';
import { LessonPlansService } from './modules/bookings/lesson-plans.service.js';
import { LeadsController } from './modules/b2b/leads.controller.js';
import { LeadsService } from './modules/b2b/leads.service.js';
import { HealthController } from './modules/health/health.controller.js';
import { LegalController } from './modules/legal/legal.controller.js';
import { LegalService } from './modules/legal/legal.service.js';
import { MeController } from './modules/me/me.controller.js';
import { MeService } from './modules/me/me.service.js';
import { SessionsController } from './modules/me/sessions.controller.js';
import { LanguagesController, OnboardingController } from './modules/onboarding/onboarding.controller.js';
import { OnboardingService } from './modules/onboarding/onboarding.service.js';
import { AccountDeletionService } from './modules/privacy/account-deletion.service.js';
import { DataExportService } from './modules/privacy/data-export.service.js';
import { PrivacyController } from './modules/privacy/privacy.controller.js';
import { ReauthService } from './modules/privacy/reauth.service.js';
import { RetentionService } from './modules/privacy/retention.service.js';
import { TariffsController } from './modules/tariffs/tariffs.controller.js';
import { TariffsService } from './modules/tariffs/tariffs.service.js';
import { MyScheduleController, TutorsController } from './modules/tutors/tutors.controller.js';
import { TutorsService } from './modules/tutors/tutors.service.js';
import { TutorAdminService } from './modules/tutors/tutor-admin.service.js';
import { AdminController } from './modules/admin/admin.controller.js';
import { ComplaintsController } from './modules/complaints/complaints.controller.js';
import { ComplaintsService } from './modules/complaints/complaints.service.js';
import { ConsentsController } from './modules/consents/consents.controller.js';
import { TutorStrikesService } from './modules/tutors/tutor-strikes.service.js';
import { NotificationSettingsController, SubscriptionUrgentController } from './modules/notifications/notifications.controller.js';
import { NotificationsService } from './modules/notifications/notifications.service.js';
import { SecurityService } from './modules/security/security.service.js';
import { AdminGuard } from './modules/admin/admin.guard.js';
import { AdminService } from './modules/admin/admin.service.js';
import { PlatformStatusService } from './modules/admin/platform-status.service.js';
import { AiGatewayService } from './modules/ai/ai-gateway.service.js';
import { EntitlementsService } from './modules/learning/entitlements.service.js';
import { LearningController } from './modules/learning/learning.controller.js';
import { LevelTestService } from './modules/learning/level-test.service.js';
import { ProgressService } from './modules/learning/progress.service.js';
import { WordsService } from './modules/learning/words.service.js';
import { ClubController, ContentAdminController, ContentController } from './modules/content/content.controller.js';
import { ClubService } from './modules/content/club.service.js';
import { ContentService } from './modules/content/content.service.js';
import { GameWriterService } from './modules/content/game-writer.service.js';
import { StoryWriterService } from './modules/content/story-writer.service.js';
import { LessonPlanGeneratorService } from './modules/bookings/lesson-plan-generator.service.js';
import { LiveKitService } from './modules/video/livekit.service.js';
import { VideoController } from './modules/video/video.controller.js';
import { VideoService } from './modules/video/video.service.js';
import { LiveKitWebhookController } from './modules/webhooks/livekit-webhook.controller.js';
import { WebhookEventsService } from './modules/webhooks/webhook-events.service.js';

/** Everything that talks to the outside world, so tests can swap it. */
export interface AppDeps {
  config: AppConfig;
  db: Db;
  kv: Kv;
  clock: Clock;
  sms: SmsSender;
  email: EmailSender;
  captcha: CaptchaVerifier;
  leadNotifier: LeadNotifier;
  /** null or left out = the Telegram bot is off. */
  telegram?: TelegramClient | null;
}

/**
 * One module for now. As the product grows, each folder in src/modules becomes
 * its own Nest module (modular monolith) with explicit exports.
 */
import { StudentPlanController } from './modules/plan/student-plan.controller.js';
import { GiftsController } from './modules/gifts/gifts.controller.js';
import { GiftsService } from './modules/gifts/gifts.service.js';
import { StudentPlanService } from './modules/plan/student-plan.service.js';
import { CourseController } from './modules/course/course.controller.js';
import { CourseService } from './modules/course/course.service.js';
import { StudentProfileService } from './modules/course/student-profile.service.js';
import { LessonChatService } from './modules/course/lesson-chat.service.js';
import { StudySetsController } from './modules/study-sets/study-sets.controller.js';
import { StudySetsService } from './modules/study-sets/study-sets.service.js';
@Module({})
export class AppModule {
  static forRoot(deps: AppDeps): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, LegalController, AuthController, MeController, SessionsController, OnboardingController, LanguagesController, PrivacyController, TariffsController, LeadsController, VideoController, BookingsController, LessonOffersController, LessonPlansController, TutorsController, MyScheduleController, LiveKitWebhookController, AdminController, GiftsController, ComplaintsController, ConsentsController, NotificationSettingsController, SubscriptionUrgentController, StudentPlanController, LearningController, ContentController, ContentAdminController, ClubController, CourseController, StudySetsController, AnalyticsController, TelegramController, TelegramEnterController],
      providers: [
        { provide: CONFIG, useValue: deps.config },
        { provide: DB, useValue: deps.db },
        { provide: KV, useValue: deps.kv },
        { provide: CLOCK, useValue: deps.clock },
        { provide: SMS_SENDER, useValue: deps.sms },
        { provide: EMAIL_SENDER, useValue: deps.email },
        { provide: CAPTCHA_VERIFIER, useValue: deps.captcha },
        { provide: LEAD_NOTIFIER, useValue: deps.leadNotifier },
        { provide: TELEGRAM, useValue: deps.telegram ?? null },
        { provide: PasswordPolicy, useValue: new PasswordPolicy(deps.config.PASSWORD_DENYLIST_PATH) },
        { provide: APP_FILTER, useClass: ErrorFilter },
        { provide: APP_GUARD, useClass: ClientHeaderGuard },
        RateLimitService,
        AnalyticsService,
        AdminAnalyticsService,
        IdempotencyService,
        LegalService,
        MeService,
        OnboardingService,
        ReauthService,
        AccountDeletionService,
        DataExportService,
        RetentionService,
        ChallengeService,
        SessionService,
        SessionGuard,
        AuthService,
        TariffsService,
        LeadsService,
        LiveKitService,
        VideoService,
        BookingsService,
        LessonOffersService,
        RecordingsService,
        LessonNotesService,
        LessonPlansService,
        CourseService,
        StudentProfileService,
        LessonChatService,
        StudySetsService,
        AiGatewayService,
        EntitlementsService,
        LevelTestService,
        WordsService,
        GameWriterService,
        StoryWriterService,
        ContentService,
        ClubService,
        ProgressService,
        LessonPlanGeneratorService,
        TutorsService,
        TutorAdminService,
        AdminService,
        PlatformStatusService,
        AdminGuard,
        TutorStrikesService,
        ComplaintsService,
        TelegramService,
        TelegramDeskService,
        TelegramLoginService,
        NotificationsService,
        SecurityService,
        StudentPlanService,
        GiftsService,
        WebhookEventsService,
      ],
    };
  }
}
