/** The title, or the file name when the title is blank. */
export function displayTitle(title: string, path: string): string {
  return title.trim() ? title : path.slice(path.lastIndexOf('/') + 1);
}
