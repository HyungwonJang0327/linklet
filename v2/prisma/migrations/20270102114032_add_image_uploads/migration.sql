-- AlterTable
ALTER TABLE "wishlist_items" ADD COLUMN     "imageUploadId" UUID;

-- CreateTable
CREATE TABLE "image_uploads" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "key" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "releasedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "image_uploads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "image_uploads_key_key" ON "image_uploads"("key");

-- CreateIndex
CREATE INDEX "image_uploads_userId_idx" ON "image_uploads"("userId");

-- CreateIndex
CREATE INDEX "wishlist_items_imageUploadId_idx" ON "wishlist_items"("imageUploadId");

-- AddForeignKey
ALTER TABLE "wishlist_items" ADD CONSTRAINT "wishlist_items_imageUploadId_fkey" FOREIGN KEY ("imageUploadId") REFERENCES "image_uploads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "image_uploads" ADD CONSTRAINT "image_uploads_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
