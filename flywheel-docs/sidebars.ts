import type {SidebarsConfig} from '@docusaurus/plugin-content-docs';

// The site follows Diátaxis (https://diataxis.fr): Get started (tutorials),
// How-to guides, Concepts (explanation) and Reference. Self-hosting has its
// own how-to and reference pages. Add a page here when you write it. A
// category with no pages breaks the build.
const sidebars: SidebarsConfig = {
  docs: [
    {type: 'doc', id: 'index', label: 'Introduction'},
    {
      type: 'category',
      label: 'Get started',
      collapsible: false,
      items: ['get-started/install', 'get-started/first-team', 'get-started/first-week', 'get-started/build-a-team'],
    },
    {
      type: 'category',
      label: 'How-to guides',
      collapsible: false,
      items: [
        'how-to/goals-and-measures',
        'how-to/agents',
        'how-to/skills-and-documents',
        'how-to/routines',
        'how-to/team-settings',
        'how-to/chat',
        'how-to/correct-learnings',
        'how-to/secrets',
        'how-to/kubernetes-environment',
        'how-to/ssh-browser',
        'how-to/connect-an-account',
        'how-to/tool-permissions',
        'how-to/inbox',
        'how-to/review-work',
        'how-to/read-a-run',
      ],
    },
    {
      type: 'category',
      label: 'Concepts',
      collapsible: false,
      items: [
        'concepts/how-flywheel-works',
        'concepts/work-products-and-tasks',
        'concepts/experiments',
        'concepts/plans',
        'concepts/harnesses',
        'concepts/connectors-and-permissions',
        'concepts/memory',
        'concepts/approvals',
        'concepts/data-and-privacy',
      ],
    },
    {
      type: 'category',
      label: 'Self-hosting',
      collapsible: false,
      items: [
        'self-hosting/server-tutorial',
        'self-hosting/docker',
        'self-hosting/kubernetes',
        'self-hosting/existing-hindsight',
        'self-hosting/backup-restore',
        'self-hosting/troubleshoot-update-rollback',
        'self-hosting/architecture',
        'self-hosting/configuration',
        'self-hosting/cli',
      ],
    },
    {
      type: 'category',
      label: 'Reference',
      collapsible: false,
      items: ['reference/glossary'],
    },
  ],
};

export default sidebars;
