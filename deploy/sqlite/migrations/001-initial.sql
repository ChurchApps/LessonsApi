CREATE TABLE "actions" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "lessonId" TEXT COLLATE NOCASE,
  "roleId" TEXT COLLATE NOCASE,
  "actionType" TEXT COLLATE NOCASE,
  "content" TEXT COLLATE NOCASE,
  "sort" INTEGER,
  "resourceId" TEXT COLLATE NOCASE,
  "assetId" TEXT COLLATE NOCASE,
  "externalVideoId" TEXT COLLATE NOCASE,
  "addOnId" TEXT COLLATE NOCASE
);
CREATE INDEX "actions_idx_actions_lesson" ON "actions" ("lessonId");

CREATE TABLE "addOnPlaylistItems" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "playlistId" TEXT COLLATE NOCASE,
  "addOnId" TEXT COLLATE NOCASE,
  "sort" REAL
);

CREATE TABLE "addOnPlaylists" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "providerId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE
);

CREATE TABLE "addOns" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "providerId" TEXT COLLATE NOCASE,
  "category" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "image" TEXT COLLATE NOCASE,
  "addOnType" TEXT COLLATE NOCASE,
  "fileId" TEXT COLLATE NOCASE
);

CREATE TABLE "assets" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "resourceId" TEXT COLLATE NOCASE,
  "fileId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "sort" INTEGER
);

CREATE TABLE "bundles" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "contentType" TEXT COLLATE NOCASE,
  "contentId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "fileId" TEXT COLLATE NOCASE,
  "pendingUpdate" BIT CHECK ("pendingUpdate" IN (0,1))
);
CREATE INDEX "bundles_idx_bundles_content" ON "bundles" ("contentType", "contentId");
CREATE INDEX "bundles_idx_bundles_pending" ON "bundles" ("pendingUpdate");

CREATE TABLE "classrooms" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "recentGroupId" TEXT COLLATE NOCASE,
  "upcomingGroupId" TEXT COLLATE NOCASE
);
CREATE INDEX "classrooms_idx_classrooms_church_groups" ON "classrooms" ("churchId", "recentGroupId", "upcomingGroupId");

CREATE TABLE "customizations" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "venueId" TEXT COLLATE NOCASE,
  "classroomId" TEXT COLLATE NOCASE,
  "contentType" TEXT COLLATE NOCASE,
  "contentId" TEXT COLLATE NOCASE,
  "action" TEXT COLLATE NOCASE,
  "actionContent" TEXT COLLATE NOCASE
);

CREATE TABLE "downloads" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "lessonId" TEXT COLLATE NOCASE,
  "fileId" TEXT COLLATE NOCASE,
  "userId" TEXT COLLATE NOCASE,
  "churchId" TEXT COLLATE NOCASE,
  "ipAddress" TEXT COLLATE NOCASE,
  "downloadDate" DATETIME,
  "fileName" TEXT COLLATE NOCASE
);
CREATE INDEX "downloads_idx_downloads_date" ON "downloads" ("downloadDate");
CREATE INDEX "downloads_idx_downloads_lesson_church" ON "downloads" ("lessonId", "churchId");

CREATE TABLE "externalProviders" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "apiUrl" TEXT COLLATE NOCASE
);

CREATE TABLE "externalVideos" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "contentType" TEXT COLLATE NOCASE,
  "contentId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "videoProvider" TEXT COLLATE NOCASE,
  "videoId" TEXT COLLATE NOCASE,
  "seconds" REAL,
  "loopVideo" BIT CHECK ("loopVideo" IN (0,1)),
  "download720" TEXT COLLATE NOCASE,
  "download1080" TEXT COLLATE NOCASE,
  "download4k" TEXT COLLATE NOCASE,
  "play720" TEXT COLLATE NOCASE,
  "play1080" TEXT COLLATE NOCASE,
  "play4k" TEXT COLLATE NOCASE,
  "thumbnail" TEXT COLLATE NOCASE,
  "downloadsExpire" DATETIME
);

CREATE TABLE "files" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "fileName" TEXT COLLATE NOCASE,
  "contentPath" TEXT COLLATE NOCASE,
  "fileType" TEXT COLLATE NOCASE,
  "size" INTEGER,
  "dateModified" DATETIME,
  "seconds" INTEGER,
  "thumbPath" TEXT COLLATE NOCASE
);
CREATE INDEX "files_idx_files_church" ON "files" ("churchId");

CREATE TABLE "ipDetails" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "ipAddress" TEXT COLLATE NOCASE,
  "city" TEXT COLLATE NOCASE,
  "state" TEXT COLLATE NOCASE,
  "country" TEXT COLLATE NOCASE,
  "lat" REAL,
  "lon" REAL,
  "isp" TEXT COLLATE NOCASE
);

CREATE TABLE "lessons" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "studyId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "slug" TEXT COLLATE NOCASE,
  "title" TEXT COLLATE NOCASE,
  "sort" INTEGER,
  "image" TEXT COLLATE NOCASE,
  "live" BIT CHECK ("live" IN (0,1)),
  "description" TEXT COLLATE NOCASE,
  "videoEmbedUrl" TEXT COLLATE NOCASE,
  "bottomLine" TEXT COLLATE NOCASE,
  "verse" TEXT COLLATE NOCASE,
  "parentQuestion" TEXT COLLATE NOCASE,
  "parentNote" TEXT COLLATE NOCASE
);
CREATE INDEX "lessons_idx_lessons_live" ON "lessons" ("live");
CREATE INDEX "lessons_idx_lessons_study_live_sort" ON "lessons" ("studyId", "live", "sort");

CREATE TABLE "programs" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "providerId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "slug" TEXT COLLATE NOCASE,
  "image" TEXT COLLATE NOCASE,
  "shortDescription" TEXT COLLATE NOCASE,
  "description" TEXT COLLATE NOCASE,
  "videoEmbedUrl" TEXT COLLATE NOCASE,
  "live" BIT CHECK ("live" IN (0,1)),
  "aboutSection" TEXT COLLATE NOCASE,
  "age" TEXT COLLATE NOCASE,
  "sort" INTEGER
);
CREATE INDEX "programs_idx_programs_provider_live" ON "programs" ("providerId", "live");

CREATE TABLE "providers" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "live" BIT CHECK ("live" IN (0,1))
);

CREATE TABLE "resources" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "contentType" TEXT COLLATE NOCASE,
  "contentId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "category" TEXT COLLATE NOCASE,
  "bundleId" TEXT COLLATE NOCASE,
  "loopVideo" BIT DEFAULT 0 CHECK ("loopVideo" IN (0,1))
);
CREATE INDEX "resources_idx_resources_bundle" ON "resources" ("bundleId");
CREATE INDEX "resources_idx_resources_content" ON "resources" ("contentType", "contentId");

CREATE TABLE "roles" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "lessonId" TEXT COLLATE NOCASE,
  "sectionId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "sort" INTEGER
);

CREATE TABLE "schedules" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "classroomId" TEXT COLLATE NOCASE,
  "scheduledDate" DATE,
  "externalProviderId" TEXT COLLATE NOCASE,
  "programId" TEXT COLLATE NOCASE,
  "studyId" TEXT COLLATE NOCASE,
  "lessonId" TEXT COLLATE NOCASE,
  "venueId" TEXT COLLATE NOCASE,
  "displayName" TEXT COLLATE NOCASE
);
CREATE INDEX "schedules_idx_schedules_church_classroom" ON "schedules" ("churchId", "classroomId");
CREATE INDEX "schedules_idx_schedules_date" ON "schedules" ("scheduledDate");

CREATE TABLE "sections" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "lessonId" TEXT COLLATE NOCASE,
  "venueId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "sort" INTEGER,
  "materials" TEXT COLLATE NOCASE
);

CREATE TABLE "studies" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "programId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "slug" TEXT COLLATE NOCASE,
  "image" TEXT COLLATE NOCASE,
  "shortDescription" TEXT COLLATE NOCASE,
  "description" TEXT COLLATE NOCASE,
  "videoEmbedUrl" TEXT COLLATE NOCASE,
  "sort" INTEGER,
  "live" BIT CHECK ("live" IN (0,1))
);

CREATE TABLE "studyCategories" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "programId" TEXT COLLATE NOCASE,
  "studyId" TEXT COLLATE NOCASE,
  "categoryName" TEXT COLLATE NOCASE,
  "sort" REAL
);

CREATE TABLE "variants" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "resourceId" TEXT COLLATE NOCASE,
  "fileId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "downloadDefault" BIT CHECK ("downloadDefault" IN (0,1)),
  "playerDefault" BIT CHECK ("playerDefault" IN (0,1)),
  "hidden" BIT CHECK ("hidden" IN (0,1))
);
CREATE INDEX "variants_idx_variants_resource" ON "variants" ("resourceId");

CREATE TABLE "venues" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "lessonId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "sort" INTEGER
);

CREATE TABLE "yearPlanWeeks" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "yearPlanId" TEXT COLLATE NOCASE,
  "week" INTEGER,
  "lessonId" TEXT COLLATE NOCASE,
  "externalProviderId" TEXT COLLATE NOCASE,
  "programId" TEXT COLLATE NOCASE,
  "studyId" TEXT COLLATE NOCASE,
  "venueId" TEXT COLLATE NOCASE,
  "studyName" TEXT COLLATE NOCASE,
  "lessonName" TEXT COLLATE NOCASE,
  "venueName" TEXT COLLATE NOCASE,
  "anchor" TEXT COLLATE NOCASE
);
CREATE UNIQUE INDEX "yearPlanWeeks_idx_yearPlanWeeks_plan_week" ON "yearPlanWeeks" ("yearPlanId", "week");

CREATE TABLE "yearPlans" (
  "id" TEXT COLLATE NOCASE PRIMARY KEY NOT NULL,
  "churchId" TEXT COLLATE NOCASE,
  "name" TEXT COLLATE NOCASE,
  "slug" TEXT COLLATE NOCASE,
  "programId" TEXT COLLATE NOCASE,
  "venuePreference" TEXT COLLATE NOCASE,
  "sort" INTEGER,
  "live" BIT CHECK ("live" IN (0,1)),
  "startMonth" INTEGER
);
CREATE INDEX "yearPlans_idx_yearPlans_church_live" ON "yearPlans" ("churchId", "live");
CREATE VIEW "labelledBundles" AS
SELECT
  b.id AS id,
  b.churchId AS churchId,
  b.contentType AS contentType,
  b.contentId AS contentId,
  b.name AS name,
  b.fileId AS fileId,
  b.pendingUpdate AS pendingUpdate,
  IFNULL(IFNULL(l.name, s.name), p.name) AS contentName,
  IFNULL(l.studyId, s.id) AS studyId,
  IFNULL(s.programId, p.id) AS programId
FROM bundles b
  LEFT JOIN programs p ON (b.contentType = 'program' AND p.id = b.contentId)
  LEFT JOIN studies s ON (b.contentType = 'study' AND s.id = b.contentId)
  LEFT JOIN lessons l ON (b.contentType = 'lesson' AND l.id = b.contentId);
