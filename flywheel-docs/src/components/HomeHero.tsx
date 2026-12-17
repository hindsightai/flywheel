import React, {type ReactNode} from 'react';
import Link from '@docusaurus/Link';
import useBaseUrl from '@docusaurus/useBaseUrl';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import styles from './HomeHero.module.css';

/**
 * The top of the docs landing page: the product name, a two-sentence
 * description, the install command and the team loop diagram. The page H1 is
 * here, because docs/index.mdx hides its own title.
 */
export default function HomeHero(): ReactNode {
  const {siteConfig} = useDocusaurusContext();
  const repoUrl = siteConfig.customFields?.repoUrl as string;
  const light = useBaseUrl('/img/feedback-loop-light.svg');
  const dark = useBaseUrl('/img/feedback-loop-dark.svg');

  return (
    <div className={styles.hero}>
      <div className={styles.copy}>
        <h1 className={styles.title}>Hindsight Flywheel</h1>
        <p className={styles.subtitle}>
          Flywheel runs teams of Claude Code or Codex agents against a goal and the measures you set. It stores reviews
          of finished work in Hindsight memory. Agents can search that memory for similar past work.
        </p>
        <div className={styles.install}>
          <code>npx @hindsightai/flywheel onboard</code>
        </div>
        <div className={styles.links}>
          <Link className={styles.primary} to="#quick-start">
            Quick start
          </Link>
          <Link className={styles.secondary} to={repoUrl}>
            GitHub
          </Link>
        </div>
      </div>
      <div className={styles.figure}>
        <img
          className={styles.loopLight}
          src={light}
          alt="The team loop around the Hindsight agent memory platform: set a goal, plan and execute, measure results, identify improvements, adapt the plan."
        />
        <img className={styles.loopDark} src={dark} alt="" aria-hidden="true" />
      </div>
    </div>
  );
}
