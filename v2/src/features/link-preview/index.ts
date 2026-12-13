// features/link-preview 공개 API — 다른 기능·app 은 '@/features/link-preview' 로만 import 한다(ESLint FEATURE_BOUNDARY).
// fetchLinkPreview 는 server-only 라 이 index 를 **클라이언트 컴포넌트에서 import 하지 않는다**(빌드 에러로 막힌다).
// 이 기능 안의 클라이언트 코드(components·hooks)는 './schema' 를 직접 import 한다.
export { fetchLinkPreview } from './server/service'
export { type LinkPreviewDto, linkPreviewDtoSchema } from './dto'
export { linkPreviewInputSchema, type LinkPreviewInput } from './schema'
