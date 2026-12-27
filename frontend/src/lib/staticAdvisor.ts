import { matchesMajor as _matchesMajor, searchKey as _searchKey } from "./matching";
import { directionDetail as _directionDetail, filterDirections as _filterDirections } from "./static/advisorDirections";
import { chatFromSnapshot as _chatFromSnapshot } from "./static/advisorChat";
import { interviewFromSnapshot as _interviewFromSnapshot, openingInterview as _openingInterview } from "./static/advisorInterview";

export type { AdvisorCatalog, AdvisorIndex } from "@/types/advisorCatalog";
export const matchesMajor = _matchesMajor;
export const searchKey = _searchKey;
export const filterDirections = _filterDirections;
export const directionDetail = _directionDetail;
export const chatFromSnapshot = _chatFromSnapshot;
export const openingInterview = _openingInterview;
export const interviewFromSnapshot = _interviewFromSnapshot;
