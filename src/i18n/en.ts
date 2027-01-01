// Centralized English copy dictionary structured so future locales (e.g. Hindi `hi`)
// can drop in cleanly without rewriting components.
export const EN_COPY = {
  brand: 'FriendCheck',
  nav: {
    discover: 'Discover',
    create: 'Create',
    library: 'My Quizzes',
    space: 'Creator Space',
    leaderboard: 'Leaderboard',
    newQuiz: 'New Quiz',
  },
  discover: {
    eyebrow: 'Social quizzes for friends and group chats',
    headline: 'Find out who actually knows you best.',
    subhead:
      'Write a quick multiple-choice quiz about your habits, music taste, or group chat lore. Send the link to friends and compare scores right away.',
    openLinkHeading: 'Have a quiz link?',
    openLinkPlaceholder: 'Paste a FriendCheck link or quiz code',
    openLinkCta: 'Open Quiz',
    openLinkError: 'Enter a valid quiz link or code.',
  },
  library: {
    title: 'My Quizzes',
    subtitle:
      'Quizzes unlocked in this browser session or synced across devices linked to your Creator Space.',
    emptyTitle: 'No quizzes in this browser yet',
    emptyBody:
      'Create a quiz to get a private non-expiring link and recovery code, or unlock an existing quiz below.',
    signOutAll: 'Sign out all',
  },
  space: {
    title: 'Creator Space',
    subtitle:
      'Keep your quizzes synced across your phone and desktop without an email, password, or account.',
  },
  dashboard: {
    backToLibrary: 'Back to My Quizzes',
    statsPlays: 'Submissions',
    statsAverage: 'Avg accuracy',
    statsBest: 'Top score',
    statsFastest: 'Fastest',
    tabLeaderboard: 'Leaderboard',
    tabParticipants: 'Participants',
    tabAnswerKey: 'Answer Key',
  },
  play: {
    closedHeading: 'This quiz is closed',
    closedBody:
      'The creator is no longer accepting new submissions for this quiz. You can still view the leaderboard.',
    alreadySubmittedHeading: 'You already submitted this quiz',
    alreadySubmittedBody:
      'One attempt is recorded per browser cookie. Note: clearing cookies or switching browsers allows a new attempt.',
    shareChallenge: 'Copy Challenge',
    shareWhatsApp: 'Share on WhatsApp',
    createInviteHeading: 'Your turn to create a quiz',
    createInviteBody:
      'Your friends think they know you? Put them to the test. Create your own FriendCheck quiz and share it with them.',
    createInviteCta: 'Create Your Own Quiz',
  },
  footer: {
    tagline: 'FriendCheck — Social quiz website',
    note: 'Private quizzes are visible only via link; no account or email required.',
  },
} as const;
