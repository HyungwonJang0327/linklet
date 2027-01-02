-- DropForeignKey
ALTER TABLE "public"."wishlist_items" DROP CONSTRAINT "wishlist_items_imageUploadId_fkey";

-- DropForeignKey
ALTER TABLE "public"."image_uploads" DROP CONSTRAINT "image_uploads_userId_fkey";

-- DropIndex
DROP INDEX "public"."wishlist_items_imageUploadId_idx";

-- AlterTable
ALTER TABLE "public"."wishlist_items" DROP COLUMN "imageUploadId";

-- DropTable
DROP TABLE "public"."image_uploads";
