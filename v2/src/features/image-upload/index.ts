// features/image-upload 공개 API — 다른 기능·app 은 '@/features/image-upload' 로만 import 한다(ESLint FEATURE_BOUNDARY).
// uploadImage 는 server-only 라 이 index 를 **클라이언트 컴포넌트에서 import 하지 않는다**(빌드 에러로 막힌다).
// 이 기능 안의 클라이언트 코드(components·hooks)는 './limits'·'./image-type' 을 직접 import 한다.
export { uploadImage } from './server/service'
export { type UploadedImageDto, uploadedImageDtoSchema } from './dto'
export { IMAGE_EXTENSIONS, type ImageType } from './image-type'
export { MAX_IMAGE_BYTES, MAX_IMAGE_BYTES_PER_USER } from './limits'
