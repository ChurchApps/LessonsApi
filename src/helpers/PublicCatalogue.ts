import type { Repositories } from "../repositories";

// Only fetch fields rendered in the catalogue. Concurrent independent reads
// avoid paying one serial relay round trip for every level of the tree.
export async function publicCatalogue(repo: Repositories, providerId?: string) {
  const [programs, studies, lessons, venues] = await Promise.all([
    providerId ? repo.program.loadPublicByProviderId(providerId) : repo.program.loadPublicAll(),
    repo.study.loadPublicAll(),
    repo.lesson.loadPublicTree(),
    repo.venue.loadPublicTree()
  ]);
  return { programs, byProgram: children(studies, "programId"), byStudy: children(lessons, "studyId"), byLesson: children(venues, "lessonId") };
}

// Return children in the same order as the repository, in a single pass per table.
export function children<T>(rows: T[], parent: keyof T) {
  const groups = new Map<T[keyof T], T[]>();
  for (const row of rows) {
    const key = row[parent];
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return (id: T[keyof T]) => groups.get(id) ?? [];
}

// Never infer public URLs from an untrusted request Host header.
export function lessonsUrl(path: string) {
  if (process.env.APP_ENV !== "selfhost") return "https://api.lessons.church" + path;
  const base = process.env.LESSONS_PUBLIC_URL || (process.env.CONTENT_ROOT || "").replace(/\/content\/?$/, "");
  return base.replace(/\/$/, "") + path;
}
