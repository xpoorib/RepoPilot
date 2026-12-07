export interface Project {
  id: string;
  name: string;
  files: number;
  modules: number;
  findings: number;
  bytes: number;
  active: boolean;
  children: Project[];
  sizeLabel: string;
}
