// features/wishlist 공개 API — 다른 기능·app 은 '@/features/wishlist' 로만 import 한다(ESLint FEATURE_BOUNDARY).
// 클라이언트 컴포넌트가 값으로 import 해도 되는 것만 둔다. 서비스는 '@/features/wishlist/server' 에 있다(server-only).
export {
  type ItemDto,
  itemDtoSchema,
  type WishlistDetailDto,
  wishlistDetailDtoSchema,
  type WishlistSummaryDto,
  wishlistSummaryDtoSchema,
} from './dto'
export { MAX_ITEMS_PER_WISHLIST, MAX_WISHLISTS_PER_USER } from './limits'
export {
  createItemInputSchema,
  type CreateItemInput,
  createWishlistInputSchema,
  type CreateWishlistInput,
  deleteItemsInputSchema,
  type DeleteItemsInput,
  ITEM_TEXT_MAX,
  reorderItemsInputSchema,
  type ReorderItemsInput,
  updateItemInputSchema,
  type UpdateItemInput,
  updateWishlistInputSchema,
  type UpdateWishlistInput,
  WISHLIST_CATEGORIES,
  WISHLIST_TEXT_MAX,
} from './schema'
