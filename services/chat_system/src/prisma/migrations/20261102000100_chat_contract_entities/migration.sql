ALTER TABLE "chat"."message"
  ADD COLUMN "reply_to_id" BIGINT;

CREATE INDEX "message_reply_to_id_idx"
  ON "chat"."message"("reply_to_id");

ALTER TABLE "chat"."message"
  ADD CONSTRAINT "message_reply_to_id_fkey"
  FOREIGN KEY ("reply_to_id") REFERENCES "chat"."message"("message_id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "chat"."reaction" (
  "reaction_id" BIGSERIAL NOT NULL,
  "message_id" BIGINT NOT NULL,
  "user_id" BIGINT NOT NULL,
  "emoji" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "reaction_pkey" PRIMARY KEY ("reaction_id")
);
CREATE UNIQUE INDEX "reaction_message_id_user_id_emoji_key"
  ON "chat"."reaction"("message_id", "user_id", "emoji");
CREATE INDEX "reaction_message_id_idx" ON "chat"."reaction"("message_id");
ALTER TABLE "chat"."reaction"
  ADD CONSTRAINT "reaction_message_id_fkey" FOREIGN KEY ("message_id")
  REFERENCES "chat"."message"("message_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "chat"."reaction"
  ADD CONSTRAINT "reaction_user_id_fkey" FOREIGN KEY ("user_id")
  REFERENCES "chat"."user"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "chat"."file" (
  "file_id" BIGSERIAL NOT NULL,
  "message_id" BIGINT NOT NULL,
  "name" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "type" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  CONSTRAINT "file_pkey" PRIMARY KEY ("file_id")
);
CREATE INDEX "file_message_id_idx" ON "chat"."file"("message_id");
ALTER TABLE "chat"."file"
  ADD CONSTRAINT "file_message_id_fkey" FOREIGN KEY ("message_id")
  REFERENCES "chat"."message"("message_id") ON DELETE CASCADE ON UPDATE CASCADE;
