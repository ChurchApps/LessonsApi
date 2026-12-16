-- Some MySQL installs lack the queue flag read by ExternalVideoRepository.
ALTER TABLE externalVideos ADD COLUMN pendingUpdate BIT NOT NULL DEFAULT 0 CHECK (pendingUpdate IN (0,1));
CREATE INDEX external_video_pending ON externalVideos(pendingUpdate);
CREATE INDEX schedule_current ON schedules(classroomId, scheduledDate);
CREATE INDEX downloads_summary ON downloads(churchId, lessonId, downloadDate);
