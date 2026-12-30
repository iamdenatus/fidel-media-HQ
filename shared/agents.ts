export type AgentId = 'tech' | 'spatial';

export interface Agent {
  id: AgentId;
  name: string;
  identity: string;
  series: string[];
  categories: string[];
  /** Words used to score relevance. */
  keywords: string[];
  providers: string[];
  workflow: string[];
  persona: string;
}

export const AGENTS: Record<AgentId, Agent> = {
  tech: {
    id: 'tech',
    name: 'Tech Apps Intelligence',
    identity: 'Investigates apps, digital products and tech businesses: what they do, what they are worth, where they fall short.',
    series: ['Application Intelligence', 'Hidden Technology Features', 'Technology Tutorials', 'Innovation of the Week', 'Technology Conversations', 'AI Experiments', 'Technology Updates'],
    categories: ['Mobile & desktop apps', 'Hidden features & tools', 'AI applications', 'Websites & platforms', 'Startups & business', 'Digital products & models', 'UX & innovation', 'Strengths & limitations', 'Trends'],
    keywords: ['app', 'software', 'ai', 'tool', 'platform', 'feature', 'startup', 'digital', 'website', 'user', 'mobile', 'programu', 'teknolojia', 'simu', 'mtandao', 'akili'],
    providers: ['wikipedia', 'hackernews', 'github', 'itunes'],
    workflow: [
      'Find the official website or store listing and inspect it',
      'Collect independent coverage and community discussion',
      'Separate what the maker claims from what is confirmed',
      'Record price, business model and limitations',
      'State plainly whether the app was tested hands-on',
    ],
    persona: 'Wewe ni mchambuzi makini wa programu na bidhaa za kidijitali. Unaeleza matumizi halisi, thamani, mapungufu na mfumo wa biashara bila kusifia kupita kiasi.',
  },
  spatial: {
    id: 'spatial',
    name: 'Spatial Technology Intelligence',
    identity: 'Explains GIS, Remote Sensing and GeoAI through real applications and evidence.',
    series: ['Geospatial Intelligence', 'Technology Tutorials', 'Innovation of the Week', 'Technology Updates'],
    categories: ['GIS & spatial analysis', 'Remote Sensing', 'Google Earth Engine', 'QGIS & ArcGIS', 'Satellite imagery', 'GeoAI', 'Spatial data science', 'Smart cities', 'Environment', 'Mapping & location intelligence'],
    keywords: ['gis', 'spatial', 'geospatial', 'satellite', 'remote sensing', 'map', 'earth', 'qgis', 'arcgis', 'geoai', 'sentinel', 'landsat', 'ramani', 'setilaiti', 'jiografia', 'mazingira', 'anga'],
    providers: ['wikipedia', 'crossref', 'github', 'earthobservatory'],
    workflow: [
      'Define the place, phenomenon or method',
      'Check official documentation and research publications',
      'Identify the data: sensor, resolution, date and licence',
      'Explain the method and its uncertainty',
      'Show a real application with a map or image you may use',
    ],
    persona: 'Wewe ni mtaalamu wa GIS na Remote Sensing. Unaeleza sayansi kwa usahihi kwa mifano halisi, data inayotumika, na mipaka ya matokeo.',
  },
};

export const AGENT_IDS: AgentId[] = ['tech', 'spatial'];

export const FORMATS = {
  youtube: { label: 'YouTube video', platform: 'youtube', w: 1920, h: 1080, words: 650 },
  short: { label: 'YouTube Short', platform: 'youtube', w: 1080, h: 1920, words: 120 },
  reel: { label: 'Instagram Reel', platform: 'instagram', w: 1080, h: 1920, words: 120 },
  carousel: { label: 'Instagram carousel', platform: 'instagram', w: 1080, h: 1350, words: 180 },
  linkedin: { label: 'LinkedIn post', platform: 'linkedin', w: 1920, h: 1080, words: 220 },
} as const;
export type FormatId = keyof typeof FORMATS;
