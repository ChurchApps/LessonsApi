import { controller, httpGet } from "inversify-express-utils";
import express from "express";
import { LessonsBaseController } from "./LessonsBaseController";
import { Program } from "../models";

interface SearchDocument {
  id: string;
  type: "program" | "study" | "lesson";
  name: string;
  description: string;
  slug: string;
  image: string;
  age: string;
  programName: string;
  programSlug: string;
  studyName: string;
  studySlug: string;
  lessonSlug: string;
  categories: string;
  lessonCount: number;
  verse?: string;
  bottomLine?: string;
}

// Keeps the rows of each group in their query order.
function groupBy<T, K extends keyof T>(rows: T[], key: K): Map<T[K], T[]> {
  const result = new Map<T[K], T[]>();
  for (const row of rows) {
    const group = result.get(row[key]);
    if (group) group.push(row);
    else result.set(row[key], [row]);
  }
  return result;
}

@controller("/search")
export class SearchController extends LessonsBaseController {
  @httpGet("/export")
  public async export(req: express.Request<{}, {}, null>, res: express.Response): Promise<unknown> {
    return this.actionWrapperAnon(req, res, async () => {
      const documents: SearchDocument[] = [];

      // Four reads in all, however many programs and studies there are.
      const [programs, allStudies, categories, lessons] = await Promise.all([
        this.repositories.program.loadPublicAll(),
        this.repositories.study.loadPublicAll(),
        this.repositories.studyCategory.loadPublicAll(),
        this.repositories.lesson.loadPublicAll()
      ]);

      // Create maps for lookups
      const programMap = new Map<string, Program>(programs.map(p => [p.id, p]));

      // A study whose program or provider is not live has no page to link to.
      const studies = allStudies.filter(s => programMap.has(s.programId));

      const categoriesByProgram = groupBy(categories, "programId");
      const studyCategoryMap = new Map<string, string[]>();
      for (const program of programs) {
        for (const cat of categoriesByProgram.get(program.id) || []) {
          if (!studyCategoryMap.has(cat.studyId)) studyCategoryMap.set(cat.studyId, []);
          studyCategoryMap.get(cat.studyId)!.push(cat.categoryName);
        }
      }
      const lessonsByStudy = groupBy(lessons, "studyId");

      // Add programs as searchable documents
      for (const program of programs) {
        documents.push({
          id: `program-${program.id}`,
          type: "program",
          name: program.name || "",
          description: program.description || program.shortDescription || "",
          slug: program.slug || "",
          image: program.image || "",
          age: program.age || "",
          programName: program.name || "",
          programSlug: program.slug || "",
          studyName: "",
          studySlug: "",
          lessonSlug: "",
          categories: "",
          lessonCount: 0
        });
      }

      // Add studies as searchable documents
      for (const study of studies) {
        const program = programMap.get(study.programId);
        const categories = studyCategoryMap.get(study.id) || [];

        documents.push({
          id: `study-${study.id}`,
          type: "study",
          name: study.name || "",
          description: study.description || study.shortDescription || "",
          slug: study.slug || "",
          image: study.image || "",
          age: program?.age || "",
          programName: program?.name || "",
          programSlug: program?.slug || "",
          studyName: study.name || "",
          studySlug: study.slug || "",
          lessonSlug: "",
          categories: categories.join(", "),
          lessonCount: study.lessonCount || 0
        });
      }

      // Add lessons as searchable documents
      for (const study of studies) {
        const program = programMap.get(study.programId);
        const categories = studyCategoryMap.get(study.id) || [];

        for (const lesson of lessonsByStudy.get(study.id) || []) {
          documents.push({
            id: `lesson-${lesson.id}`,
            type: "lesson",
            name: lesson.title || lesson.name || "",
            description: lesson.description || "",
            slug: lesson.slug || "",
            image: lesson.image || study.image || "",
            age: program?.age || "",
            programName: program?.name || "",
            programSlug: program?.slug || "",
            studyName: study.name || "",
            studySlug: study.slug || "",
            lessonSlug: lesson.slug || "",
            categories: categories.join(", "),
            lessonCount: 0,
            verse: lesson.verse || "",
            bottomLine: lesson.bottomLine || ""
          });
        }
      }

      return documents;
    });
  }
}
