import { useEffect, useMemo, useState, type MutableRefObject } from "react";
import { getChildItems, type DriveItem, type DriveUserNav } from "@/features/file/model";
import { mapFileNodeToDriveItem } from "@/features/file/mappers";
import { useTranslations } from "@/i18n/react";
import { searchFileNodes, type DriveSpaceScope } from "@/lib/drive-api";
import type { RegisteredShare } from "@/features/share/registry";
import {
  defaultDriveSearchFilters,
  getSizeRangeFilter,
  getUpdatedFromFilter,
  hasActiveDriveSearchFilters,
  sortDriveItems,
  type DriveSearchFilters,
  type DriveSortBy,
  type DriveSortDirection,
} from "./drive-search-model";
import { withShareFlags } from "./drive-workbench-helpers";

const searchPageSize = 100;

type UseDriveSearchOptions = {
  activeNav: DriveUserNav;
  activeTagId?: string | null;
  allKnownItems: DriveItem[];
  archivedItems: DriveItem[];
  currentFolderId: string | null;
  currentFolderName?: string;
  currentSpaceRootLabel: string;
  driveItems: DriveItem[];
  getApiFeedback: (error: unknown, fallbackKey?: string, scope?: "form" | "global" | "share") => string;
  registeredSharesRef: MutableRefObject<RegisteredShare[]>;
  searchEnabled: boolean;
  spaceScope: DriveSpaceScope;
  workspaceId: string | null;
};

export function useDriveSearch({
  activeNav,
  activeTagId = null,
  allKnownItems,
  archivedItems,
  currentFolderId,
  currentFolderName,
  currentSpaceRootLabel,
  driveItems,
  getApiFeedback,
  registeredSharesRef,
  searchEnabled,
  spaceScope,
  workspaceId,
}: UseDriveSearchOptions) {
  const t = useTranslations();
  const [filtersActive, setFiltersActive] = useState(false);
  const [searchFilters, setSearchFilters] = useState<DriveSearchFilters>(defaultDriveSearchFilters);
  const [searchItems, setSearchItems] = useState<DriveItem[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResultKey, setSearchResultKey] = useState("");
  const [searchResultScopeKey, setSearchResultScopeKey] = useState("");
  const [settledSearchKey, setSettledSearchKey] = useState("");
  const [searchRetryVersion, setSearchRetryVersion] = useState(0);
  const [searchTotal, setSearchTotal] = useState(0);
  const [query, setQuery] = useState("");

  const hasSearchFilters = useMemo(() => hasActiveDriveSearchFilters(searchFilters), [searchFilters]);
  const serverSearchActive = Boolean(workspaceId && searchEnabled && (query.trim().length > 0 || hasSearchFilters));
  const effectiveTagId = activeNav === "tags" ? (activeTagId ?? null) : null;
  const searchScopeKey = useMemo(
    () => JSON.stringify({ activeNav, effectiveTagId, spaceScope, workspaceId }),
    [activeNav, effectiveTagId, spaceScope, workspaceId],
  );
  const searchContextParentNodeId = searchFilters.state === "context" && activeNav === "drive" && currentFolderId
    ? currentFolderId
    : undefined;
  const searchRequestKey = useMemo(() => JSON.stringify({
    activeNavForView: activeNav,
    effectiveTagId,
    filters: searchFilters,
    parentNodeId: searchContextParentNodeId ?? null,
    query: query.trim(),
    spaceScope,
    workspaceId,
  }), [activeNav, effectiveTagId, query, searchContextParentNodeId, searchFilters, spaceScope, workspaceId]);
  const [searchCursor, setSearchCursor] = useState({ key: searchRequestKey, offset: 0 });
  if (searchCursor.key !== searchRequestKey) {
    setSearchCursor({ key: searchRequestKey, offset: 0 });
  }
  const searchOffset = searchCursor.key === searchRequestKey ? searchCursor.offset : 0;
  const searchExecutionKey = JSON.stringify([searchRequestKey, searchOffset, searchRetryVersion]);
  const searchLoading = serverSearchActive && settledSearchKey !== searchExecutionKey;
  const scopedSearchItems = useMemo(
    () => (searchResultScopeKey === searchScopeKey ? searchItems : []),
    [searchItems, searchResultScopeKey, searchScopeKey],
  );
  const searchCanLoadMore = serverSearchActive && searchResultKey === searchRequestKey && !searchLoading && scopedSearchItems.length < searchTotal;
  const searchLoadingMore = searchLoading && searchOffset > 0;
  const fileModuleSourceItems = useMemo(() => {
    if (!serverSearchActive) return allKnownItems;
    const searchIds = new Set(scopedSearchItems.map((item) => item.id));
    return [...scopedSearchItems, ...allKnownItems.filter((item) => !searchIds.has(item.id))];
  }, [allKnownItems, scopedSearchItems, serverSearchActive]);
  const filteredFiles = useMemo(() => {
    const sortForView = (items: DriveItem[]) => sortDriveItems(items, searchFilters);
    if (serverSearchActive) {
      let scope = scopedSearchItems;
      if (activeNav === "starred") scope = scope.filter((item) => item.starred);
      if (activeNav === "tags") {
        scope = effectiveTagId
          ? scope.filter((item) => item.tags?.some((tag) => tag.id === effectiveTagId))
          : scope.filter((item) => (item.tags?.length ?? 0) > 0);
      }
      return sortForView(scope);
    }
    if (activeNav === "shared") return sortForView(driveItems.filter((item) => item.shared));
    if (activeNav === "starred") return sortForView(driveItems.filter((item) => item.starred));
    if (activeNav === "tags") {
      const taggedItems = effectiveTagId
        ? driveItems.filter((item) => item.tags?.some((tag) => tag.id === effectiveTagId))
        : driveItems.filter((item) => (item.tags?.length ?? 0) > 0);
      return sortForView(taggedItems);
    }
    if (activeNav === "recent") return sortForView(driveItems);
    if (activeNav === "trash") return sortForView(archivedItems);
    return sortForView(getChildItems(currentFolderId, driveItems));
  }, [activeNav, archivedItems, currentFolderId, driveItems, effectiveTagId, scopedSearchItems, searchFilters, serverSearchActive]);
  const searchScopeLabel = useMemo(() => {
    if (activeNav === "drive") return currentFolderName ?? currentSpaceRootLabel;
    if (activeNav === "settings") return t("app.settings");
    return t(`nav.${activeNav}`);
  }, [activeNav, currentFolderName, currentSpaceRootLabel, t]);

  useEffect(() => {
    if (!serverSearchActive || !workspaceId) {
      const clearTimer = window.setTimeout(() => {
        setSearchItems([]);
        setSearchError(null);
        setSearchResultKey("");
        setSearchResultScopeKey("");
        setSearchTotal(0);
        setSettledSearchKey("");
      }, 0);
      return () => window.clearTimeout(clearTimer);
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      const state = searchFilters.state === "context"
        ? activeNav === "trash" ? "archived" : "active"
        : searchFilters.state;
      const shared = activeNav === "shared" ? "shared" : searchFilters.shared;
      const createdFrom = getUpdatedFromFilter(searchFilters.created);
      const updatedFrom = getUpdatedFromFilter(searchFilters.updated);
      const sizeRange = getSizeRangeFilter(searchFilters.size);

      setSearchError(null);
      void searchFileNodes({
        workspaceId,
        query: query.trim() || undefined,
        state,
        shared,
        ...(activeNav === "starred" ? { starred: true } : {}),
        ...(effectiveTagId
          ? { tagId: effectiveTagId }
          : activeNav === "tags"
            ? { tagged: true }
            : {}),
        ...(searchContextParentNodeId !== undefined ? { parentNodeId: searchContextParentNodeId } : {}),
        spaceScope,
        ...(searchFilters.type !== "all" ? { type: searchFilters.type } : {}),
        ...(createdFrom ? { createdFrom } : {}),
        ...(updatedFrom ? { updatedFrom } : {}),
        ...sizeRange,
        sortBy: searchFilters.sortBy,
        sortDirection: searchFilters.sortDirection,
        limit: searchPageSize,
        offset: searchOffset,
      }).then((result) => {
        if (cancelled) return;
        const nextItems = withShareFlags(result.items.map(mapFileNodeToDriveItem), registeredSharesRef.current);
        setSearchItems((current) => {
          if (searchOffset === 0) return nextItems;
          const currentIds = new Set(current.map((item) => item.id));
          return [...current, ...nextItems.filter((item) => !currentIds.has(item.id))];
        });
        setSearchTotal(result.total);
        setSearchResultKey(searchRequestKey);
        setSearchResultScopeKey(searchScopeKey);
        setSearchError(null);
      }).catch((error) => {
        if (cancelled) return;
        setSearchError(getApiFeedback(error, "files.loadFailed"));
      }).finally(() => {
        if (!cancelled) setSettledSearchKey(searchExecutionKey);
      });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeNav, effectiveTagId, getApiFeedback, query, registeredSharesRef, searchContextParentNodeId, searchExecutionKey, searchFilters, searchOffset, searchRequestKey, searchScopeKey, serverSearchActive, spaceScope, workspaceId]);

  const applyDriveSort = (sortBy: DriveSortBy, sortDirection: DriveSortDirection) => {
    setSearchFilters((filters) => ({
      ...filters,
      sortBy,
      sortDirection,
    }));
  };
  const clearSearchFilters = () => {
    setSearchFilters(defaultDriveSearchFilters);
    setFiltersActive(false);
  };
  const loadMoreSearchResults = () => {
    setSearchCursor((cursor) => ({
      key: searchRequestKey,
      offset: (cursor.key === searchRequestKey ? cursor.offset : 0) + searchPageSize,
    }));
  };
  const resetSearchResults = () => {
    setSearchItems([]);
    setSearchResultKey("");
    setSearchResultScopeKey("");
    setSettledSearchKey("");
    setSearchTotal(0);
    setSearchCursor({ key: "", offset: 0 });
  };
  const retrySearch = () => setSearchRetryVersion((version) => version + 1);

  return {
    applyDriveSort,
    clearSearchFilters,
    fileModuleSourceItems,
    filteredFiles,
    filtersActive,
    hasSearchFilters,
    loadMoreSearchResults,
    query,
    resetSearchResults,
    retrySearch,
    searchCanLoadMore,
    searchError: searchLoading ? null : searchError,
    searchFilters,
    searchLoading,
    searchLoadingMore,
    searchScopeLabel,
    searchTotal,
    serverSearchActive,
    setQuery,
    setSearchFilters,
    toggleFilters: () => setFiltersActive((value) => !value),
  };
}
