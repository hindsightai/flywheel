export interface EntryStory {
  heading?: string;
  steps: readonly (readonly [title: string, description: string])[];
}

/** Editorial introductions to the work; each key also names its catalog photograph. */
export const entryStories: Readonly<Record<string, EntryStory | undefined>> = {
  "run-a-youtube-channel": {
    heading: "What happens first",
    steps: [
      ["Meet your Producer", "Your team lead sends you a message as soon as you start. You can reply with ideas or questions."],
      ["Shape the channel plan", "The Producer studies your channel or topic, finds an audience, and drafts a plan. You can give feedback on the voice and visual style."],
      ["Review your pilot video", "The team takes one topic from fact sheet to finished video. You review the pilot before it goes public."],
    ],
  },
  "automate-seo-strategy": {
    heading: "How the team grows search traffic",
    steps: [
      ["Find the gaps in search", "The Editor looks at your site and the pages already ranking. The team identifies queries your audience is asking that your pages could answer better."],
      ["Turn a search term into a page", "The Researcher briefs the article, the Editor shapes the outline, and the Writer drafts it. A Reviewer checks the result against the brief and your house style."],
      ["Publish, then see what worked", "The Editor publishes to your site or hands you a finished article. The team checks its search performance after one, two, and four weeks."],
    ],
  },
  "turn-visitors-into-customers": {
    heading: "How the team improves conversions",
    steps: [
      ["Find where visitors leave", "You choose what counts as a conversion, such as a purchase, signup, or booked meeting. The Analyst looks for the step where visitors drop off."],
      ["Test one change on the page", "The team compares two versions of the page. Before either goes live, it chooses what to measure and how long to run the test."],
      ["See which version converted better", "When the test ends, the Analyst explains what changed, including when neither version did better, and recommends what to keep."],
    ],
  },
  "watch-competitors": {
    steps: [
      ["Watch for changes", "The team tracks competitors’ pages and records what changed and when."],
      ["Update the comparison", "A writer turns the change into a battlecard with sources your sales team can check."],
      ["Put it in your sellers’ hands", "The Analyst reviews the claims before the update goes to the people selling."],
    ],
  },
  "look-for-investment-opportunities": {
    steps: [
      ["Set the criteria", "Your team uses your investment rules to screen funding records."],
      ["Investigate the matches", "An analyst checks the evidence behind each opportunity that clears the screen."],
      ["Read the investment memo", "Review why the opportunity fits, what is uncertain, and whether to pursue it."],
    ],
  },
  "book-qualified-meetings": {
    steps: [
      ["Find likely buyers", "The team identifies prospects that match your criteria."],
      ["Start a conversation", "It prepares outreach, follows up, and qualifies interested replies."],
      ["Book the meeting", "Qualified prospects get a time on the calendar with the context your seller needs."],
    ],
  },
  "answer-support-tickets": {
    steps: [
      ["Triage the request", "The team reads each new ticket and routes it to a responder."],
      ["Help the customer", "The responder answers the question or asks for the missing information."],
      ["Follow through", "Open tickets stay visible until the issue is resolved or needs more help."],
    ],
  },
  "keep-documentation-up-to-date": {
    steps: [
      ["Spot a product change", "The team identifies documentation affected by a change."],
      ["Revise the instructions", "A writer updates the relevant passages and checks them against the product."],
      ["Publish the correction", "The revision goes through review before reaching your readers."],
    ],
  },
  "write-and-send-the-newsletter": {
    steps: [
      ["Plan the issue", "The Editor chooses the subject and the order of stories for your list."],
      ["Write and check it", "The team drafts the issue in your voice and checks every link."],
      ["Send and learn", "The team records the send and uses opens and clicks to inform future issues."],
    ],
  },
  "publish-long-form-content": {
    steps: [
      ["Choose a reader question", "The team selects a topic and outlines the answer your audience needs."],
      ["Make the piece", "The team develops an article or explainer video in the format the topic calls for."],
      ["Review and publish", "The lead reviews the work before it reaches your audience."],
    ],
  },
  "run-social-media": {
    steps: [
      ["Plan the week", "The team chooses a topic, network, and time for each post."],
      ["Review the drafts", "Posts are written for each network and come to you for approval."],
      ["Publish on schedule", "The team publishes each approved post in its slot and records the result."],
    ],
  },
  "distribute-content-on-social": {
    steps: [
      ["Pick up a published piece", "The team starts with your original content and the networks you use."],
      ["Adapt it for each network", "Each post is written for its destination and points readers back to the source."],
      ["Distribute the posts", "The team reviews the versions and tracks their publication."],
    ],
  },
  "get-recommended-in-ai-tools": {
    steps: [
      ["Find the questions buyers ask", "The team studies answers to relevant questions and the sources those answers cite."],
      ["Identify where you belong", "It looks for useful details missing from the sources those answers cite."],
      ["Work on the mention", "The team publishes a sourced answer and tracks whether AI answers cite it."],
    ],
  },
  "screen-and-schedule-job-applicants": {
    steps: [
      ["Set the hiring bar", "The team uses your written criteria to screen each application."],
      ["Review the match", "Applicants are assessed against each criterion and a reason is recorded."],
      ["Coordinate interviews", "The team offers times, confirms the panel’s calendar, and tracks the outcome."],
    ],
  },
  "onboard-new-employees": {
    steps: [
      ["Start from an accepted offer", "The team opens an onboarding record and gathers the details for the new hire."],
      ["Arrange access and equipment", "It tracks account requests and equipment orders against the start date."],
      ["Check the first week", "The team confirms readiness for day one and follows up on anything still outstanding."],
    ],
  },
  "process-vendor-invoices": {
    steps: [
      ["Match each invoice", "The team checks the bill against the purchase and flags discrepancies."],
      ["Resolve exceptions", "Questions go to the right person and approvals are recorded."],
      ["Track payment", "Approved invoices are scheduled and checked through to payment."],
    ],
  },
  "order-to-cash": {
    steps: [
      ["Capture the order", "The team gathers billing details when a sale closes."],
      ["Prepare the invoice", "It drafts and submits the invoice with the information the customer needs."],
      ["Follow up on payment", "The team tracks outstanding balances and records when payment arrives."],
    ],
  },
  "start-from-nothing": {
    steps: [
      ["Describe the work", "Tell the team what you want it to do and what a good result looks like."],
      ["Shape the plan", "The lead turns your brief into a plan for the work and its measures."],
      ["Work with your lead", "Follow the work and reply in your inbox when the lead asks for feedback."],
    ],
  },
};
