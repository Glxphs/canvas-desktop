import type { PrivacySettings } from "@/store/useAppStore";

export function isNameHidden(privacy: PrivacySettings): boolean {
  return privacy.enabled && privacy.hideName;
}

export function isGradeHidden(privacy: PrivacySettings): boolean {
  return privacy.enabled && privacy.blurGrades;
}

export function isCourseHidden(privacy: PrivacySettings): boolean {
  return privacy.enabled && privacy.blurCourses;
}

export function getCourseAlias(
  courseId: number,
  orderedCourseIds?: number[]
): string {
  if (orderedCourseIds && orderedCourseIds.length > 0) {
    const idx = orderedCourseIds.indexOf(courseId);
    if (idx !== -1) return `Course ${idx + 1}`;
  }
  return `Course ${Math.abs(courseId) % 100}`;
}

export function formatPrivateCourseName(
  privacy: PrivacySettings,
  realName: string,
  courseId: number,
  orderedCourseIds?: number[]
): string {
  if (isCourseHidden(privacy)) {
    return getCourseAlias(courseId, orderedCourseIds);
  }
  return realName;
}

export function formatPrivateGrade(
  privacy: PrivacySettings,
  realText: string,
  placeholder = "Hidden"
): string {
  if (isGradeHidden(privacy)) return placeholder;
  return realText;
}

export function formatPrivateUserName(
  privacy: PrivacySettings,
  realName: string
): string {
  if (isNameHidden(privacy)) return "Private";
  return realName;
}
