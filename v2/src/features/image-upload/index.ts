// features/image-upload 공개 API — 다른 기능·app 은 '@/features/image-upload' 로만 import 한다(ESLint FEATURE_BOUNDARY).
// 클라이언트 컴포넌트가 값으로 import 해도 되는 것만 둔다. 서비스는 '@/features/image-upload/server' 에 있다(server-only).
export { type UploadedImageDto, uploadedImageDtoSchema } from './dto'
export { uploadErrorMessageKey } from './i18n-keys'
export { IMAGE_EXTENSIONS, type ImageType } from './image-type'
export { MAX_IMAGE_BYTES, MAX_IMAGE_BYTES_PER_USER } from './limits'
