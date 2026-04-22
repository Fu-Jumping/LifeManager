import type { Course, CourseException, Semester } from '../types';
import { appRepository, type AppRepository } from './appRepository';

export interface CalendarRepository {
  readCourses: () => Promise<Course[]>;
  writeCourses: (courses: Course[]) => Promise<Course[]>;
  readCourseExceptions: () => Promise<CourseException[]>;
  writeCourseExceptions: (courseExceptions: CourseException[]) => Promise<CourseException[]>;
  readSemesters: () => Promise<Semester[]>;
  writeSemesters: (semesters: Semester[]) => Promise<Semester[]>;
}

export const createCalendarRepository = (
  deps: { appRepo?: AppRepository } = {},
): CalendarRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    readCourses: async () => appRepo.readCollection('courses'),
    writeCourses: async (courses) => {
      await appRepo.writeCollection('courses', courses);
      return courses;
    },
    readCourseExceptions: async () => appRepo.readCollection('courseExceptions'),
    writeCourseExceptions: async (courseExceptions) => {
      await appRepo.writeCollection('courseExceptions', courseExceptions);
      return courseExceptions;
    },
    readSemesters: async () => appRepo.readCollection('semesters'),
    writeSemesters: async (semesters) => {
      await appRepo.writeCollection('semesters', semesters);
      return semesters;
    },
  };
};

export const calendarRepository = createCalendarRepository();
