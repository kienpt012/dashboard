import type { Role } from './auth';
export type { Role };
export type ScopeKind='GLOBAL'|'DEPARTMENT';

export type Department={id:string;code:string;name:string;color:string;description?:string;shortName?:string|null;kind?:string;responsibilities?:string|null;sortOrder?:number;isActive:boolean;version:number;_count?:{users:number;targets:number;feedbacks?:number}};
export type Target={
  docRef?:string|null;
  linkGroupId?:string|null;
  id:string;
  code:string;
  title:string;
  description?:string;
  unit:string;
  targetValue:number;
  currentValue:number;
  weight:number;
  year:number;
  frequency:'MONTHLY'|'QUARTERLY'|'SEMIANNUAL'|'YEARLY';
  direction:'HIGHER_IS_BETTER'|'LOWER_IS_BETTER';
  status:string;
  dueDate:string;
  version:number;
  publicationVersion:number;
  isArchived:boolean;
  archivedAt?:string|null;
  archivedBy?:string|null;
  archiveReason?:string|null;
  isPublic:boolean;
  isHighlighted:boolean;
  publicOrder?:number|null;
  lastReportedAt?:string|null;
  publishedValue?:number|null;
  publishedTargetValue?:number|null;
  publishedDirection?:'HIGHER_IS_BETTER'|'LOWER_IS_BETTER'|null;
  publishedStatus?:string|null;
  publishedCode?:string|null;
  publishedTitle?:string|null;
  publishedDescription?:string|null;
  publishedUnit?:string|null;
  publishedWeight?:number|null;
  publishedYear?:number|null;
  publishedFrequency?:'MONTHLY'|'QUARTERLY'|'YEARLY'|null;
  publishedDueDate?:string|null;
  publishedDepartmentName?:string|null;
  publishedDepartmentColor?:string|null;
  publishedHighlighted?:boolean|null;
  publishedOrder?:number|null;
  publishedAt?:string|null;
  publishedBy?:string|null;
  progress?:number;
  pendingUpdates?:number;
  department:Department;
  frameworkId?:string|null;
  framework?:{id:string;code:string;name:string;kind:string}|null;
  kind?:'PLAN'|'SCORE'|'TASK'|'STAT';
  ordinal?:string|null;
  standardCode?:string|null;
  groupName?:string|null;
  parentId?:string|null;
  maxScore?:number|null;
  valueSource?:'MANUAL'|'COMPUTED'|'CHILDREN';
  assigneeId?:string|null;
  assignee?:{id:string;fullName:string;position?:string|null}|null;
  assignedAt?:string|null;
  targetText?:string|null;
  issuingLevel?:'CENTRAL'|'PROVINCE'|'LOCAL';
  legalBasis?:string|null;
  directiveCount?:number;
  evaluationCount?:number;
  childCount?:number;
  coordinators?:{department:{id:string;name:string}}[];
  updates?:{id:string;value:number;valueText?:string|null;periodKey?:string|null;createdAt:string;user?:{fullName:string}|null}[];
};
export type User={
  id:string;
  username:string;
  fullName:string;
  email?:string;
  phone?:string|null;
  role:Role;
  isActive:boolean;
  departmentId?:string|null;
  department?:Department|null;
  position?:string|null;
  lastLoginAt?:string|null;
  version:number;
};

export type DataScope={kind:ScopeKind;departmentId?:string;departmentName?:string};
export type ScopedResponse<T>={data:T;scope:DataScope};
export type AuthMeResponse=User|{user:User;scope?:DataScope};
/** Nhãn và tông màu của trạng thái chỉ tiêu.
 *  `color` là tên tông trong hệ thống thiết kế (xem styles/README.md), dùng trực tiếp
 *  làm lớp cho `.badge` / `.status`: neutral | ok | warn | bad | info. */
export const statusMeta:Record<string,{label:string;color:string}>={
  NOT_STARTED:{label:'Chưa bắt đầu',color:'neutral'},
  ON_TRACK:{label:'Đúng tiến độ',color:'ok'},
  AT_RISK:{label:'Có rủi ro',color:'warn'},
  OVERDUE:{label:'Quá hạn',color:'bad'},
  COMPLETED:{label:'Hoàn thành',color:'info'},
};

export type FeedbackCategory=
  |'INFRASTRUCTURE'
  |'ENVIRONMENT'
  |'ADMINISTRATIVE_PROCEDURE'
  |'SECURITY_ORDER'
  |'SOCIAL_WELFARE'
  |'CULTURE_EDUCATION'
  |'OTHER';

export type FeedbackPriority='LOW'|'NORMAL'|'HIGH'|'URGENT';
export type FeedbackStatus=
  |'RECEIVED'
  |'ASSIGNED'
  |'IN_PROGRESS'
  |'WAITING_CITIZEN'
  |'PENDING_REVIEW'
  |'RESOLVED'
  |'CLOSED'
  |'REJECTED'
  |'REOPENED';
export type FeedbackMessageVisibility='INTERNAL'|'PUBLIC';

export type FeedbackMessage={
  id:string;
  body:string;
  visibility?:FeedbackMessageVisibility;
  authorId?:string|null;
  authorName:string;
  createdAt:string;
};

export type FeedbackEvent={
  id:string;
  action:string;
  fromStatus?:FeedbackStatus|null;
  toStatus?:FeedbackStatus|null;
  actorId?:string|null;
  actorName?:string;
  note?:string|null;
  createdAt:string;
};

export type FeedbackAttachment={
  id:string;
  originalName:string;
  mimeType:string;
  size:number;
  sha256?:string;
  createdAt:string;
};

export type Feedback={
  id:string;
  code:string;
  title:string;
  content:string;
  category:FeedbackCategory;
  priority:FeedbackPriority;
  status:FeedbackStatus;
  submitterName:string;
  submitterPhone:string;
  submitterEmail?:string|null;
  address?:string|null;
  preferredContact:'PHONE'|'EMAIL';
  departmentId?:string|null;
  department?:Department|null;
  assignedToId?:string|null;
  assignedTo?:Pick<User,'id'|'username'|'fullName'|'role'|'departmentId'|'isActive'>|null;
  dueAt?:string|null;
  firstResponseDueAt?:string|null;
  firstResponseAt?:string|null;
  waitingCitizenAt?:string|null;
  citizenResponseDueAt?:string|null;
  submittedForReviewAt?:string|null;
  submittedForReviewBy?:string|null;
  resolvedAt?:string|null;
  closedAt?:string|null;
  resolutionSummary?:string|null;
  rejectionReason?:string|null;
  closureReason?:'RESOLVED'|'NO_CITIZEN_RESPONSE'|'OUT_OF_SCOPE'|null;
  version:number;
  reopenCount:number;
  reopenRequestedAt?:string|null;
  reopenRequestReason?:string|null;
  reopenRequestCount:number;
  reopenRequestDecision?:'APPROVED'|'REJECTED'|null;
  reopenRequestDecisionNote?:string|null;
  reopenRequestReviewedAt?:string|null;
  rating?:number|null;
  ratingComment?:string|null;
  ratedAt?:string|null;
  isPublic:boolean;
  publicTitle?:string|null;
  publicSummary?:string|null;
  publicPublishedAt?:string|null;
  createdAt:string;
  updatedAt:string;
  messages?:FeedbackMessage[];
  events?:FeedbackEvent[];
  attachments?:FeedbackAttachment[];
  _count?:{messages:number;attachments?:number};
};

export type FeedbackListResponse={items:Feedback[];total:number;page:number;pageSize:number};
export type FeedbackStats={
  total:number;
  received:number;
  inProgress:number;
  awaitingCitizen:number;
  waitingCitizenExpired:number;
  pendingReview:number;
  reopenRequested:number;
  resolved:number;
  overdue:number;
  dueSoon:number;
  averageRating:number|null;
  ratingCount:number;
};

export type PublicFeedbackCreated={
  code:string;
  lookupSecret:string;
  status:FeedbackStatus;
  createdAt:string;
  version:number;
  message:string;
};

export type PublicFeedbackMessage=Pick<FeedbackMessage,'body'|'authorName'|'createdAt'>;
export type PublicFeedbackEvent = Pick<
  FeedbackEvent,
  'action' | 'fromStatus' | 'toStatus' | 'createdAt'
>;

export type PublicFeedbackDetail=Pick<Feedback,
  'code'|'title'|'content'|'category'|'priority'|'status'|'address'|'dueAt'|'firstResponseDueAt'|'firstResponseAt'|'waitingCitizenAt'|'citizenResponseDueAt'|'resolvedAt'|'closedAt'|'resolutionSummary'|'rejectionReason'|'closureReason'|'rating'|'ratingComment'|'reopenRequestedAt'|'reopenRequestReason'|'reopenRequestCount'|'reopenRequestDecision'|'reopenRequestDecisionNote'|'reopenRequestReviewedAt'|'createdAt'|'updatedAt'|'version'
>&{
  departmentName?:string|null;
  messages:PublicFeedbackMessage[];
  events:PublicFeedbackEvent[];
  attachments:FeedbackAttachment[];
};

export type PublishedFeedback={
  code:string;
  category:FeedbackCategory|null;
  publicTitle:string|null;
  publicSummary:string|null;
  publicPublishedAt:string;
  resolvedAt:string|null;
  department:{name:string}|null;
};

export type PublishedFeedbackDetail={
  code:string;
  category:FeedbackCategory;
  status:FeedbackStatus;
  title:string;
  content:string;
  resolutionSummary:string|null;
  departmentName:string|null;
  createdAt:string;
  resolvedAt:string|null;
  closedAt:string|null;
  publishedAt:string;
  timeline:PublicFeedbackEvent[];
  messages:PublicFeedbackMessage[];
};

export type PublicTarget={
  key:string;
  code:string;
  title:string;
  description?:string|null;
  unit:string;
  year:number;
  frequency:'MONTHLY'|'QUARTERLY'|'YEARLY';
  dueDate:string;
  targetValue:number;
  currentValue:number;
  progress:number;
  department:string;
  departmentColor:string;
  departmentKey:string;
  status:string;
  publishedAt:string|null;
};

export type PublicOverview={
  year:number;
  total:number;
  completed:number;
  onTrack:number;
  overallProgress:number;
  updatedAt:string|null;
  departments:Array<{key:string;name:string;color:string;total:number;completed:number;progress:number}>;
  highlights:PublicTarget[];
};

export type PublicTargetListResponse={
  year:number;
  items:PublicTarget[];
  total:number;
  page:number;
  pageSize:number;
  pageCount:number;
  department:string|null;
};

export type DocumentType='KE_HOACH'|'QUYET_DINH'|'CONG_VAN'|'BAO_CAO'|'NGHI_QUYET'|'NGHI_DINH'|'THONG_TU'|'CHI_THI'|'CHUONG_TRINH'|'THONG_BAO'|'PHU_LUC'|'KHAC';
export type DocumentStatus='UPLOADED'|'PROCESSING'|'PROCESSED'|'FAILED';
export type ExtractionJobKind='DOCUMENT_PARSE'|'INDICATOR_EXTRACT';
export type ExtractionJobStatus='PENDING'|'PROCESSING'|'COMPLETED'|'FAILED'|'DEAD_LETTER'|'CANCELLED';
export type CandidateKind='NEW_INDICATOR'|'PROGRESS_UPDATE';
export type CandidateStatus='PROPOSED'|'SUBMITTED'|'APPROVED'|'REJECTED';
export type ExtractionMethod='RULE_BASED'|'LLM'|'FORM_TEMPLATE'|'TABLE';

/** B10: luật kiểm tra bản ghi; B14: xếp loại so trùng. */
export type ValidationRule='cau_truc'|'bam_nguon'|'don_vi'|'mien_gia_tri'|'nam_va_han'|'ten_chi_tieu'|'nhat_quan'|'chat_luong_ocr'|'loai_thong_tin';
export type ValidationFlag={rule:ValidationRule;message:string};
export const validationRuleLabels:Record<ValidationRule,string>={
  cau_truc:'Cấu trúc',
  bam_nguon:'Bám nguồn',
  don_vi:'Đơn vị',
  mien_gia_tri:'Miền giá trị',
  nam_va_han:'Năm và hạn',
  ten_chi_tieu:'Tên chỉ tiêu',
  nhat_quan:'Nhất quán',
  chat_luong_ocr:'Chất lượng OCR',
  loai_thong_tin:'Loại thông tin',
};
export type MatchClass='TRUNG'|'GAN_TRUNG'|'MOI';
export type SimilarTarget={id:string;code:string;title:string;unit:string;year:number;score:number};
export type OcrReading={text:string;vietocr?:string|null;second?:string|null;invalidSyllables?:string[]};

export const documentTypeLabels:Record<DocumentType,string>={
  KE_HOACH:'Kế hoạch',
  QUYET_DINH:'Quyết định',
  CONG_VAN:'Công văn',
  BAO_CAO:'Báo cáo',
  NGHI_QUYET:'Nghị quyết',
  NGHI_DINH:'Nghị định',
  THONG_TU:'Thông tư',
  CHI_THI:'Chỉ thị',
  CHUONG_TRINH:'Chương trình',
  THONG_BAO:'Thông báo',
  PHU_LUC:'Phụ lục',
  KHAC:'Khác',
};

export type SourceDocument={
  verificationRequired?:boolean;
  id:string;
  code:string;
  title:string;
  originalName:string;
  mimeType:string;
  size:number;
  docType:DocumentType;
  docNumber?:string|null;
  issuedBy?:string|null;
  issuedDate?:string|null;
  description?:string|null;
  status:DocumentStatus;
  processingError?:string|null;
  pageCount?:number|null;
  autoExtract?:boolean;
  hasTextLayer?:boolean|null;
  ocrUsed:boolean;
  /** Bộ đọc đã dựng cấu trúc văn bản (ocr-service hoặc bộ dự phòng). */
  parserVersion?:string|null;
  year?:number|null;
  departmentId?:string|null;
  department?:Pick<Department,'id'|'code'|'name'|'color'>|null;
  uploadedBy:Pick<User,'id'|'username'|'fullName'>;
  version:number;
  createdAt:string;
  updatedAt:string;
  candidateCount:number;
};

export type ExtractionJobInfo={
  id:string;
  kind:ExtractionJobKind;
  status:ExtractionJobStatus;
  attempts:number;
  lastError?:string|null;
  model?:string|null;
  promptVersion?:string|null;
  note?:string|null;
  chunksTotal?:number|null;
  chunksDone?:number|null;
  pagesTotal?:number|null;
  pagesDone?:number|null;
  stats?:Record<string,unknown>|null;
  startedAt?:string|null;
  finishedAt?:string|null;
  createdAt:string;
};

export type SourceDocumentDetail=SourceDocument&{
  hasVerificationSheets?:boolean;
  description?:string|null;
  sha256?:string;
  jobs:ExtractionJobInfo[];
  counts:{
    candidates:number;
    pages:number;
    chunks:number;
    candidatesByStatus:Partial<Record<CandidateStatus,number>>;
  };
};

export type DocumentPage={
  pageNumber:number;
  text:string;
  ocrUsed:boolean;
  ocrConfidence?:number|null;
};

export type DocumentTextResponse={
  id:string;
  code:string;
  title:string;
  status:DocumentStatus;
  pageCount?:number|null;
  pages:DocumentPage[];
};

export type CandidateFieldConfidence={
  name?:number;
  targetValue?:number;
  unit?:number;
  frequency?:number;
  deadline?:number;
  responsibleDepartment?:number;
};

export type IndicatorCandidate={
  targetText?:string|null;
  /** Kế hoạch kèm ký hiệu văn bản ghi ("> 10", "2 - 3"); null thì hiện số trần. */
  planText?:string|null;
  verificationSheetId?:string|null;
  id:string;
  documentId:string;
  document:{id:string;code:string;title:string;docNumber?:string|null;verificationRequired?:boolean};
  chunkId?:string|null;
  pageNumber?:number|null;
  kind:CandidateKind;
  status:CandidateStatus;
  extractionMethod:ExtractionMethod;
  model?:string|null;
  promptVersion?:string|null;
  name:string;
  /** Số thứ tự như văn bản ghi ("9", "a"), chỉ tiêu cha của dòng thành phần. */
  ordinal?:string|null;
  parentName?:string|null;
  description?:string|null;
  /** Lĩnh vực chuẩn (Kinh tế, Y tế…); groupName là đề mục nhóm như văn bản; documentOrder là thứ tự đọc. */
  category?:string|null;
  groupName?:string|null;
  documentOrder?:number|null;
  unit?:string|null;
  targetValue?:number|null;
  actualValue?:number|null;
  targetYear?:number|null;
  direction?:'HIGHER_IS_BETTER'|'LOWER_IS_BETTER'|null;
  frequency?:'MONTHLY'|'QUARTERLY'|'SEMIANNUAL'|'YEARLY'|null;
  deadline?:string|null;
  responsibleDepartmentName?:string|null;
  responsibleDepartmentId?:string|null;
  responsibleDepartment?:Pick<Department,'id'|'code'|'name'>|null;
  coordinatingDepartments?:string|null;
  legalBasis?:string|null;
  sourceQuote?:string|null;
  confidence:number;
  fieldConfidence?:CandidateFieldConfidence|null;
  warnings?:string[]|null;
  isDuplicateSuspect:boolean;
  matchedTargetId?:string|null;
  matchedTarget?:{id:string;code:string;title:string;unit?:string;year?:number}|null;
  /** Quy trình bản 2: nguồn tới phần tử, mục, cờ kiểm tra, cờ OCR, so trùng, gợi ý mã, gộp. */
  sourceElementIds?:string[]|null;
  headingPath?:string[]|null;
  validationFlags?:ValidationFlag[]|null;
  ocrFlags?:string[]|null;
  ocrReadings?:OcrReading[]|null;
  matchClass?:MatchClass|null;
  matchScore?:number|null;
  similarTargets?:{method:'pgvector'|'memory'|'dice';items:SimilarTarget[]}|null;
  suggestedCode?:string|null;
  suggestedCodeScore?:number|null;
  standardCode?:string|null;
  mergedTargetId?:string|null;
  mergedTarget?:{id:string;code:string;title:string}|null;
  humanEdited:boolean;
  editedFields?:string[]|null;
  reviewNote?:string|null;
  reviewedBy?:Pick<User,'id'|'username'|'fullName'>|null;
  reviewedAt?:string|null;
  createdTargetId?:string|null;
  createdTarget?:{id:string;code:string;title:string}|null;
  version:number;
  /** Bản 2: nguồn đề xuất, hạn tự thông qua (chỉ khi đã trình), cờ quyền do API tính. */
  origin?:'AI'|'HUMAN';
  submittedAt?:string|null;
  autoApproveAt?:string|null;
  autoApproved?:boolean;
  canEdit?:boolean;
  canDecide?:boolean;
  createdAt:string;
  updatedAt:string;
};

export type IndicatorCandidateDetail=IndicatorCandidate&{
  chunk?:{id:string;chunkIndex:number;pageFrom:number;pageTo:number;text:string}|null;
};

export type CopilotIntent=
  |'DASHBOARD_SUMMARY'
  |'LIST_TARGETS'
  |'TARGETS_AT_RISK'
  |'TARGETS_MISSING_REPORT'
  |'SEARCH_DOCUMENTS'
  |'LIST_CANDIDATES'
  |'BULK_APPROVE_CANDIDATES'
  |'HELP';
export type CopilotPlanner='llm'|'rules';
export type CopilotSource={tool:string;parameters:Record<string,unknown>};

export type CopilotTargetRow={
  id?:string;
  code:string;
  /** Các kỳ đã qua hạn mà chưa báo cáo (câu hỏi thiếu báo cáo). */
  missing?:string;
  title:string;
  department:string;
  progress?:number;
  status?:string;
  currentValue?:number;
  targetValue?:number;
  unit?:string;
  dueDate?:string|null;
  lastReportedAt?:string|null;
};
export type CopilotDocumentRow={
  id:string;
  code:string;
  title:string;
  docNumber?:string|null;
  status:string;
  candidates:number;
};
export type CopilotCandidateRow={
  documentId:string;
  name:string;
  value?:number|null;
  unit?:string|null;
  confidence:number;
  method:string;
  documentCode:string;
};

export type CopilotPreviewRow={
  name:string;
  value?:number|null;
  unit?:string|null;
  department:string;
  confidence:number;
};
export type CopilotResultRow={
  name:string;
  ok:boolean;
  code:string|null;
  error:string|null;
};

export type CopilotPendingAction={
  id:string;
  tool:string;
  approveCount:number;
  expiresAt:string;
};

export type CopilotResponse={
  reply:string;
  intent:CopilotIntent;
  planner:CopilotPlanner;
  source:CopilotSource;
  pendingAction?:CopilotPendingAction;
}&(
  |{rowType:'targets';rows:CopilotTargetRow[]}
  |{rowType:'documents';rows:CopilotDocumentRow[]}
  |{rowType:'candidates';rows:CopilotCandidateRow[]}
  |{rowType:'preview';rows:CopilotPreviewRow[]}
  |{rowType:'results';rows:CopilotResultRow[]}
  |{rowType?:undefined;rows?:undefined}
);
