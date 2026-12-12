-- Encyclopedia lookup job state. Existing captures stay idle.

-- CreateEnum
CREATE TYPE "LookupStatus" AS ENUM ('idle', 'running', 'finished');

-- AlterTable
ALTER TABLE "Capture" ADD COLUMN "lookup_status" "LookupStatus" NOT NULL DEFAULT 'idle';

ALTER TABLE "Capture" ADD COLUMN "lookup_started_at" TIMESTAMP(3);
