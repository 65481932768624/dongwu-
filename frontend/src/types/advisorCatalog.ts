import type {
  AllMajorsCatalogResponse,
  CareerPlaybooksResponse,
  CompetitionItem,
  DirectionsCatalogResponse,
  GraduateProgramsResponse,
  IntentTaxonomy,
  LabItem,
  MajorPlan,
  OutletItem,
  PolicyCard,
  PolicyTab,
  YrdCompanyItem,
} from "./api";

export interface SupplementRules {
  composite: string;
  grade: string;
  identity: string;
  target: string;
  skill: string;
  interest: string;
  achievement: string;
  past: string;
  future: string;
  negative: string;
  skip_skill: string;
  split: string;
  separator: string;
  hour: string;
  job: string;
  grad: string;
  plan: string;
  reference: string;
  change: string;
  levels: [string, string][];
  labels: Record<string, string>;
  constraints: Record<string, string[]>;
  additional_constraints: Omit<IntentTaxonomy["negative_constraints"][number], "recommended_alternative_tags">[];
  extras: Record<string, string>;
  concerns: Record<string, number>;
  situations: Record<string, string>;
  exclude_directions: Record<string, string[]>;
}

export interface IndexedPolicy extends PolicyCard {
  name: string;
  aliases: string[];
  search_text: string;
  collected_at: string;
  stale_warning: boolean;
}

export interface AdvisorIndex {
  supplement_rules: SupplementRules;
  module_patterns?: Record<string, string>;
  startup_cards?: PolicyCard[];
  outlet_titles?: string[];
  company_short_names?: string[];
  direction_aliases: Record<string, string[]>;
  competition_aliases?: Record<string, string[]>;
  competition_editions?: Record<string, string>;
  competition_shortcuts?: Record<string, string[]>;
  policy_patterns?: Partial<Record<PolicyTab, string>>;
  lab_skill_aliases: Record<string, string[]>;
  policies: IndexedPolicy[];
  policy_terms: Partial<Record<PolicyTab, string[]>>;
  word_stop: string[];
  undecided_pattern: string;
  follow_up_pattern: string;
  policy_cue_pattern: string;
  direction_cue_pattern: string;
  profile_intro_pattern: string;
  career_cue_pattern: string;
  interview: {
    skill_buckets_by_major?: Record<string, string>;
    major_skill_bank?: Record<string, string[]>;
    major_direction_order?: Record<string, string[]>;
    bucket_goal_priority?: Record<string, string[]>;
    bucket_work_style_priority?: Record<string, string[]>;
    bucket_exclusion_priority?: Record<string, string[]>;
    academic_paces?: string[];
    weekly_hours?: string[];
    special_concerns?: string[];
    goals: Record<string, string[]>;
    interests: string[];
    levels: string[];
    questions: string[];
    stage_advice: string[];
    goal_revision_pattern: string;
    level_pattern: string;
    policy_terms: Record<string, string[]>;
    policy_cards: (PolicyCard & { topic: string })[];
  };
}

export interface AdvisorCatalog {
  yrd_companies?: YrdCompanyItem[];
  graduate_programs?: GraduateProgramsResponse;
  career_playbooks?: CareerPlaybooksResponse;
  advisor: AdvisorIndex;
  intent_taxonomy?: IntentTaxonomy;
  directions: DirectionsCatalogResponse;
  direction_matches: Record<string, { labs: string[]; competitions: string[]; outlets: string[] }>;
  labs: LabItem[];
  competitions: CompetitionItem[];
  outlets: OutletItem[];
  major_plans: Record<string, MajorPlan>;
  majors_catalog: AllMajorsCatalogResponse;
}
