"use client";

import {
  bookmarkKey as _bookmarkKey,
  bookmarkLabels as _bookmarkLabels,
  buildStudyPlanMarkdown as _buildStudyPlanMarkdown,
  emptyManualCredits as _emptyManualCredits,
  goalLabels as _goalLabels,
  goalOptions as _goalOptions,
  grades as _grades,
  httpUrl as _httpUrl,
  majorName as _majorName,
  majors as _majors,
  offlineModel as _offlineModel,
  officialModels as _officialModels,
  planProfileKey as _planProfileKey,
  presets as _presets,
  sanitizeBookmark as _sanitizeBookmark,
  sanitizeBookmarks as _sanitizeBookmarks,
  sanitizeProfile as _sanitizeProfile,
  undergraduateYears as _undergraduateYears,
} from "./core/profileConstants";
import { safeStudentText as _safeStudentText, safeText as _safeText } from "./privacy";
import { requestError as _requestError } from "./state/errors";
import {
  checklistItemKey as _checklistItemKey,
  copyStudentCard as _copyStudentCard,
  mutateStoredValue as _mutateStoredValue,
  toggleStoredCheck as _toggleStoredCheck,
  useDebounced as _useDebounced,
  useStoredState as _useStoredState,
  writeStoredCheck as _writeStoredCheck,
} from "./state/storage";
import { useRemote as _useRemote } from "./state/useRemote";
import {
  updateGpaTerm as _updateGpaTerm,
  useAchievements as _useAchievements,
  useCalendarChecks as _useCalendarChecks,
  useDebateExperiments as _useDebateExperiments,
  useGpaStudio as _useGpaStudio,
  useInterviewMastery as _useInterviewMastery,
  useManualCredits as _useManualCredits,
  usePolicyMaterials as _usePolicyMaterials,
  usePortfolioChecks as _usePortfolioChecks,
  useUnlockedEndings as _useUnlockedEndings,
} from "./state/hooks";

export type { BookmarkItem, ManualCredits, Profile, SavedPlan } from "./core/profileConstants";
export type { GpaGradeRow, GpaStudioState } from "./state/hooks";

export const majors = _majors;
export const grades = _grades;
export const undergraduateYears = _undergraduateYears;
export const goalLabels = _goalLabels;
export const goalOptions = _goalOptions;
export const sanitizeProfile = _sanitizeProfile;
export const planProfileKey = _planProfileKey;
export const presets = _presets;
export const officialModels = _officialModels;
export const offlineModel = _offlineModel;
export const majorName = _majorName;
export const httpUrl = _httpUrl;
export const bookmarkLabels = _bookmarkLabels;
export const bookmarkKey = _bookmarkKey;
export const sanitizeBookmark = _sanitizeBookmark;
export const sanitizeBookmarks = _sanitizeBookmarks;
export const emptyManualCredits = _emptyManualCredits;
export const buildStudyPlanMarkdown = _buildStudyPlanMarkdown;

export const safeStudentText = _safeStudentText;
export const safeText = _safeText;
export const requestError = _requestError;

export const mutateStoredValue = _mutateStoredValue;
export const useStoredState = _useStoredState;
export const useDebounced = _useDebounced;
export const useRemote = _useRemote;

export const checklistItemKey = _checklistItemKey;
export const writeStoredCheck = _writeStoredCheck;
export const toggleStoredCheck = _toggleStoredCheck;
export const copyStudentCard = _copyStudentCard;

export const useUnlockedEndings = _useUnlockedEndings;
export const usePortfolioChecks = _usePortfolioChecks;
export const useInterviewMastery = _useInterviewMastery;
export const useDebateExperiments = _useDebateExperiments;
export const usePolicyMaterials = _usePolicyMaterials;
export const useCalendarChecks = _useCalendarChecks;
export const updateGpaTerm = _updateGpaTerm;
export const useGpaStudio = _useGpaStudio;
export const useAchievements = _useAchievements;
export const useManualCredits = _useManualCredits;
