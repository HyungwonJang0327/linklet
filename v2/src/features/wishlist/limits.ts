// 남용 방지 상한 — FEATURES F39, decisions/wishlist.md W8. 서버 검사와 화면 안내가 이 상수를 같이 쓴다(server-only 아님).
// 넘으면 422 LIMIT_REACHED(W10). 값을 바꾸면 FEATURES F39·planning 도 함께 고친다.

/** 사용자 한 명이 가질 수 있는 위시리스트 수 */
export const MAX_WISHLISTS_PER_USER = 20

/** 위시리스트 하나에 담을 수 있는 아이템 수 */
export const MAX_ITEMS_PER_WISHLIST = 100
