import { create } from 'zustand';

import { DEFAULT_LIBRARY_QUERY, type LibraryQuery } from '../api/library';

/**
 * Ordenacao, filtro, genero e busca de cada biblioteca, enquanto o app esta
 * aberto. Sem isto, abrir um filme e voltar zerava a escolha. Fica so em memoria
 * de proposito: ao abrir o app de novo, a grade volta ao A-Z completo.
 */
type Store = {
  byLibrary: Record<string, LibraryQuery>;
  setQuery: (libraryId: string, query: LibraryQuery) => void;
};

export const useLibraryFilters = create<Store>(set => ({
  byLibrary: {},
  setQuery: (libraryId, query) =>
    set(state => ({ byLibrary: { ...state.byLibrary, [libraryId]: query } })),
}));

export const queryFor = (byLibrary: Record<string, LibraryQuery>, libraryId: string) =>
  byLibrary[libraryId] ?? DEFAULT_LIBRARY_QUERY;
