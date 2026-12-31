import 'server-only'

// features/wishlist 의 서버 전용 공개 API — Route Handler·Server Component·다른 기능의 서비스가 '@/features/wishlist/server' 로 import 한다.
// 화면도 쓰는 스키마·DTO·상수는 '@/features/wishlist' 에 있다(decisions/architecture.md A4).
export { addItem, changeItemOrder, editItem, removeItem, removeItems } from './item-service'
export {
  createWishlist,
  getMyWishlist,
  listMyWishlists,
  removeWishlist,
  updateMyWishlist,
} from './service'
