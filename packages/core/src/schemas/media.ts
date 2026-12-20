import { z } from 'zod';

export const VIDEO_MIME_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'] as const;
export const PHOTO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MEDIA_LIMITS = {
  videoMaxBytes: 250 * 1024 * 1024,
  photoMaxBytes: 20 * 1024 * 1024,
  photosMin: 3,
  photosMax: 30,
} as const;

const mediaFileBase = {
  path: z.string().min(1),
  originalName: z.string().max(255),
  sizeBytes: z.number().int().positive(),
};

export const videoFileSchema = z
  .object({ ...mediaFileBase, mimeType: z.enum(VIDEO_MIME_TYPES) })
  .strict()
  .refine((f) => f.sizeBytes <= MEDIA_LIMITS.videoMaxBytes, 'Vídeo demasiado grande');

export const photoFileSchema = z
  .object({ ...mediaFileBase, mimeType: z.enum(PHOTO_MIME_TYPES) })
  .strict()
  .refine((f) => f.sizeBytes <= MEDIA_LIMITS.photoMaxBytes, 'Foto demasiado grande');

/** Contrato único de entrada: 1 vídeo bruto o un lote de fotos del inmueble. */
export const mediaSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('video'), video: videoFileSchema }).strict(),
  z
    .object({
      kind: z.literal('photos'),
      photos: z.array(photoFileSchema).min(MEDIA_LIMITS.photosMin).max(MEDIA_LIMITS.photosMax),
    })
    .strict(),
]);
export type MediaSource = z.infer<typeof mediaSourceSchema>;
export type VideoFile = z.infer<typeof videoFileSchema>;
export type PhotoFile = z.infer<typeof photoFileSchema>;
