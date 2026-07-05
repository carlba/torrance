-- CreateTable
CREATE TABLE "release" (
    "id" SERIAL NOT NULL,
    "file_path" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parsed_data" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "release_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "release_file_path_key" ON "release"("file_path");
