import { desktop, demo } from "../inventory";
import { emptyBook, readBook, type MockBook, type MockRoute } from "../domain/mocks";

export const mockPrefix = "stacklab.mocks.";
const books = new Map<string, MockBook>();

export function mockBook(workspace: string): MockBook {
  let book = books.get(workspace);
  if (!book) {
    try { book = desktop && !demo ? readBook(window.localStorage.getItem(mockPrefix + workspace)) : emptyBook(); } catch { book = emptyBook(); }
    books.set(workspace, book);
  }
  return book;
}
/** Returns whether the routes were also written to disk. */
export function keepMocks(workspace: string, book: MockBook) {
  books.set(workspace, book);
  try { window.localStorage.setItem(mockPrefix + workspace, JSON.stringify(book)); return true; } catch { return false; }
}
export function addMock(workspace: string, route: MockRoute) {
  const book = mockBook(workspace);
  // The newest reply for the same address replaces the older one.
  keepMocks(workspace, { ...book, routes: [route, ...book.routes.filter(old => old.method !== route.method || old.path !== route.path)] });
}
