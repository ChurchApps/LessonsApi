import { DeleteResult } from "kysely";
import { getDb } from "../db";
import { Lesson } from "../models";
import { UniqueIdHelper } from "../helpers";

export class LessonRepository {
  public save(lesson: Lesson) {
    if (UniqueIdHelper.isMissing(lesson.id)) return this.create(lesson);
    else return this.update(lesson);
  }

  public async create(lesson: Lesson) {
    lesson.id = UniqueIdHelper.shortId();
    await getDb().insertInto("lessons").values({
      id: lesson.id,
      churchId: lesson.churchId,
      studyId: lesson.studyId,
      name: lesson.name,
      slug: lesson.slug,
      title: lesson.title,
      sort: lesson.sort,
      image: lesson.image,
      live: lesson.live,
      description: lesson.description,
      videoEmbedUrl: lesson.videoEmbedUrl,
      bottomLine: lesson.bottomLine,
      verse: lesson.verse,
      parentQuestion: lesson.parentQuestion,
      parentNote: lesson.parentNote
    }).execute();
    return lesson;
  }

  public async update(lesson: Lesson) {
    await getDb().updateTable("lessons").set({
      studyId: lesson.studyId,
      name: lesson.name,
      slug: lesson.slug,
      title: lesson.title,
      sort: lesson.sort,
      image: lesson.image,
      live: lesson.live,
      description: lesson.description,
      videoEmbedUrl: lesson.videoEmbedUrl,
      bottomLine: lesson.bottomLine,
      verse: lesson.verse,
      parentQuestion: lesson.parentQuestion,
      parentNote: lesson.parentNote
    }).where("id", "=", lesson.id).where("churchId", "=", lesson.churchId).execute();
    return lesson;
  }

  public async loadByStudyId(churchId: string, studyId: string): Promise<Lesson[]> {
    return await getDb().selectFrom("lessons").selectAll().where("churchId", "=", churchId).where("studyId", "=", studyId).orderBy("sort").execute() as Lesson[];
  }

  public async loadPublicByStudyId(studyId: string): Promise<Lesson[]> {
    return await getDb().selectFrom("lessons").selectAll().where("studyId", "=", studyId).where("live", "=", true).orderBy("sort").execute() as Lesson[];
  }

  public async loadPublicByStudyIds(ids: string[]): Promise<Lesson[]> {
    if (ids.length === 0) return [];
    return await getDb().selectFrom("lessons").selectAll().where("studyId", "in", ids).where("live", "=", true).orderBy("sort").execute() as Lesson[];
  }

  public async loadPublicBySlug(studyId: string, slug: string): Promise<Lesson> {
    return await getDb().selectFrom("lessons").selectAll().where("studyId", "=", studyId).where("slug", "=", slug).where("live", "=", true).executeTakeFirst() as Lesson;
  }

  public async loadPublicByIds(ids: string[]): Promise<Lesson[]> {
    if (ids.length === 0) return [];
    return await getDb().selectFrom("lessons").selectAll().where("id", "in", ids).where("live", "=", true).execute() as Lesson[];
  }

  public async loadByIds(ids: string[]): Promise<Lesson[]> {
    if (ids.length === 0) return [];
    return await getDb().selectFrom("lessons").selectAll().where("id", "in", ids).execute() as Lesson[];
  }

  public async loadPublic(id: string): Promise<Lesson> {
    return await getDb().selectFrom("lessons").selectAll().where("id", "=", id).where("live", "=", true).executeTakeFirst() as Lesson;
  }

  public async load(churchId: string, id: string): Promise<Lesson> {
    return await getDb().selectFrom("lessons").selectAll().where("id", "=", id).where("churchId", "=", churchId).executeTakeFirst() as Lesson;
  }

  public async loadPublicTree() {
    return getDb().selectFrom("lessons")
      .select([
        "id", "studyId", "name", "title", "description", "image", "bottomLine", "verse", "parentQuestion", "parentNote"
      ])
      .where("live", "=", true).orderBy("sort").execute();
  }

  public async loadPublicAll(): Promise<Lesson[]> {
    return await getDb().selectFrom("lessons").selectAll().where("live", "=", true).orderBy("sort").execute() as Lesson[];
  }

  public async loadAll(churchId: string): Promise<Lesson[]> {
    return await getDb().selectFrom("lessons").selectAll().where("churchId", "=", churchId).orderBy("sort").execute() as Lesson[];
  }

  public async delete(churchId: string, id: string): Promise<DeleteResult[]> {
    return await getDb().deleteFrom("lessons").where("id", "=", id).where("churchId", "=", churchId).execute();
  }
}
