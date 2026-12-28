import { createContext, useContext } from "react";

export type UnreadKind = "sos" | "account" | "zone" | "article";

export const RefreshUnreadContext = createContext<(kind: UnreadKind) => void>(() => {});

/** Yêu cầu menu đếm lại số chưa xem/chờ duyệt của một mục. */
export const useRefreshUnread = () => useContext(RefreshUnreadContext);
