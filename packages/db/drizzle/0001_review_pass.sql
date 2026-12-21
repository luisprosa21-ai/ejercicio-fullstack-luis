ALTER TYPE "public"."plan_source" ADD VALUE 'review_raw' BEFORE 'edited';--> statement-breakpoint
ALTER TYPE "public"."plan_source" ADD VALUE 'reviewed' BEFORE 'edited';--> statement-breakpoint
ALTER TABLE "plan_versions" ADD COLUMN "usage" jsonb;