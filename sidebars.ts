import type {SidebarsConfig} from '@docusaurus/plugin-content-docs';

// This runs in Node.js - Don't use client-side code here (browser APIs, JSX...)

/**
 * Creating a sidebar enables you to:
 - create an ordered group of docs
 - render a sidebar for each doc of that group
 - provide next/previous navigation

 The sidebars can be generated from the filesystem, or explicitly defined here.

 Create as many sidebars as you want.
 */
const sidebars: SidebarsConfig = {
  agmlSidebar: [
    {
      type: 'category',
      label: 'Guide',
      collapsible: false,
      className: 'sidebarCategoryLabel',
      items: ['index', 'contributing-data', 'contributing-results', 'contributing-models', 'development'],
    },
    {
      type: 'category',
      label: 'Ag Stats',
      collapsible: false,
      className: 'sidebarCategoryLabel',
      items: ['ag-stats/index', 'ag-stats/nass', 'ag-stats/calicropyield'],
    },
    {
      type: 'category',
      label: 'Ag Stats',
      collapsible: false,
      className: 'sidebarCategoryLabel',
      items: ['ag-stats/index', 'ag-stats/nass', 'ag-stats/calicropyield'],
    },
    {
      type: 'category',
      label: 'Project',
      collapsible: false,
      className: 'sidebarCategoryLabel',
      items: ['credits', 'code-of-conduct', 'license'],
    },
  ],
};

export default sidebars;
