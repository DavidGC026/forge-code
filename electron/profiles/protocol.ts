export type Profile = { id: string; name: string };
export type ProfileSnapshot = { current: Profile; profiles: Profile[] };
export type ProfilesApi = {
  snapshot(): Promise<ProfileSnapshot>;
  create(name: string): Promise<ProfileSnapshot & { created: Profile }>;
  open(id: string): Promise<void>;
};
