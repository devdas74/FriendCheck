import heroFriendsImg from '../assets/images/hero_friends_quiz_1798612394318.jpg';
import weekendHabitsImg from '../assets/images/card_weekend_habits_1798612394342.jpg';
import musicTasteImg from '../assets/images/card_music_taste_1798612394576.jpg';
import foodOrdersImg from '../assets/images/card_food_orders_1798612394803.jpg';
import type { Quiz, QuizQuestion } from '../types';

export const COVER_IMAGES: Record<NonNullable<Quiz['coverKey']>, string> = {
  hero: heroFriendsImg,
  weekend: weekendHabitsImg,
  music: musicTasteImg,
  food: foodOrdersImg,
};

export const QUIZ_CATEGORIES: Quiz['category'][] = [
  'Friendship',
  'Habits',
  'Music',
  'Food',
  'Pop Culture',
];

export const STARTER_QUIZZES: Quiz[] = [
  {
    id: 'starter-weekend-habits',
    title: 'Weekend Habits & Chaos',
    description:
      'Five quick reads on Saturday mornings, group trip energy, and what actually gets someone out the door.',
    category: 'Habits',
    creatorName: 'FriendCheck Editorial',
    createdAt: '2026-12-01T10:00:00.000Z',
    coverKey: 'weekend',
    isStarter: true,
    questions: [
      {
        id: 'wh-1',
        prompt: 'What is the very first move on a completely free Saturday morning?',
        options: [
          'Coffee first, phone off for an hour',
          'Immediate brunch reservation with the group',
          'Deep-clean the kitchen to a loud playlist',
          'Sleep straight through until 11:30 AM',
        ],
        correctIndex: 0,
        note: 'Slow coffee before notifications sets the pace for the whole day.',
      },
      {
        id: 'wh-2',
        prompt: 'When plans get canceled last minute, what is the honest reaction?',
        options: [
          'Secretly thrilled to stay in sweatpants',
          'Immediately text someone else to salvage the night',
          'Go solo to a movie or diner anyway',
          'Order takeout within ninety seconds',
        ],
        correctIndex: 0,
        note: 'Canceled plans are an unexpected gift nobody admits to loving.',
      },
      {
        id: 'wh-3',
        prompt: 'On a road trip with friends, which role feels most natural?',
        options: [
          'Driver with full control of the route',
          'DJ managing the entire vibe',
          'Navigator keeping snack stops on schedule',
          'Passenger seat nap specialist',
        ],
        correctIndex: 1,
        note: 'Every group trip rises or falls on the playlist curator.',
      },
      {
        id: 'wh-4',
        prompt: 'How early does a person actually leave when they text "on my way"?',
        options: [
          'Already locking the front door',
          'Still tying shoes in the hallway',
          'Ten minutes before stepping outside',
          'Just got out of the shower',
        ],
        correctIndex: 1,
        note: 'The classic five-minute hallway optimism.',
      },
      {
        id: 'wh-5',
        prompt: 'Pick the ideal Sunday evening wind-down.',
        options: [
          'Cook a big dinner for the week ahead',
          'Long walk right before sunset',
          'Rewatch a comfort sitcom with snacks',
          'Catch up on unread group messages',
        ],
        correctIndex: 2,
        note: 'Zero stakes, familiar jokes, and couch blankets.',
      },
    ],
  },
  {
    id: 'starter-music-taste',
    title: 'Music Taste Check',
    description:
      'From car-ride aux etiquette to guilty-pleasure chorus belting, see if your friends actually know your rotation.',
    category: 'Music',
    creatorName: 'FriendCheck Editorial',
    createdAt: '2026-12-03T14:30:00.000Z',
    coverKey: 'music',
    isStarter: true,
    questions: [
      {
        id: 'mt-1',
        prompt: 'Which song cue means you are immediately handed the aux cord?',
        options: [
          'A deep-cut indie track nobody knows yet',
          'An undeniable 2000s throwback anthem',
          'A high-tempo house mix for night driving',
          'A brand-new release from this Friday',
        ],
        correctIndex: 1,
        note: 'Everybody screams the chorus to a 2000s classic.',
      },
      {
        id: 'mt-2',
        prompt: 'What is the unspoken rule for skipping someone else’s song in the car?',
        options: [
          'Wait at least until the first chorus ends',
          'Never skip without asking the DJ first',
          'Three seconds in if the vibe is wrong',
          'Only the driver gets veto power',
        ],
        correctIndex: 1,
        note: 'Respect the queue or face aux exile.',
      },
      {
        id: 'mt-3',
        prompt: 'Where do you discover most of your favorite new tracks?',
        options: [
          'Recommendations dropped in the group chat',
          'End credits of movies and TV shows',
          'Shazam-ing songs in coffee shops',
          'Algorithm radio after an album ends',
        ],
        correctIndex: 0,
        note: 'A trusted friend link beats any algorithm.',
      },
      {
        id: 'mt-4',
        prompt: 'Which concert seat is non-negotiable?',
        options: [
          'Front rail on the floor, no matter the wait',
          'Lower bowl with a clear view and legroom',
          'Lawn blanket with snacks at an amphitheater',
          'Back of the floor near the soundboard',
        ],
        correctIndex: 3,
        note: 'Best acoustics in the venue, easy exit after the encore.',
      },
      {
        id: 'mt-5',
        prompt: 'How many personal playlists do you actively maintain?',
        options: [
          'Just one giant Liked Songs archive',
          'Three to five mood-based folders',
          'Over twenty hyper-specific seasonal mixes',
          'I only play full albums front to back',
        ],
        correctIndex: 1,
        note: 'Morning, drive, focus, and dinner party covers almost everything.',
      },
    ],
  },
  {
    id: 'starter-food-orders',
    title: 'Late-Night Food Orders',
    description:
      'Settle the group dinner debate once and for all with five questions about takeout, toppings, and splitting the bill.',
    category: 'Food',
    creatorName: 'FriendCheck Editorial',
    createdAt: '2026-12-06T19:15:00.000Z',
    coverKey: 'food',
    isStarter: true,
    questions: [
      {
        id: 'fo-1',
        prompt: 'The clock hits 11:15 PM after a long night out. What gets ordered?',
        options: [
          'Garlic noodles and crispy dumplings',
          'Two corner slices of pepperoni pizza',
          'Street tacos with extra lime and salsa',
          'Breakfast sandwich and hash browns',
        ],
        correctIndex: 1,
        note: 'Fast, portable, zero cleanup.',
      },
      {
        id: 'fo-2',
        prompt: 'What is the single most controversial table habit?',
        options: [
          'Taking a fry without asking first',
          'Insisting on itemizing a $140 bill to the cent',
          'Ordering "just water" then eating half the appetizer',
          'Holding the menu for ten minutes after everyone decided',
        ],
        correctIndex: 2,
        note: 'Always order the extra fries for the table.',
      },
      {
        id: 'fo-3',
        prompt: 'Go-to move when a restaurant menu has 40 items?',
        options: [
          'Ask the server what they would order',
          'Pick the exact same favorite dish every time',
          'Read the entire menu twice before choosing',
          'Order three small plates and share them',
        ],
        correctIndex: 3,
        note: 'Variety wins whenever the table agrees to share.',
      },
      {
        id: 'fo-4',
        prompt: 'Which breakfast order never misses?',
        options: [
          'Sourdough toast, soft eggs, and hot sauce',
          'Stack of blueberry pancakes with real syrup',
          'Bagel with cream cheese and cold brew',
          'Spicy breakfast burrito wrapped in foil',
        ],
        correctIndex: 0,
        note: 'Simple, savory, and keeps you moving.',
      },
      {
        id: 'fo-5',
        prompt: 'Leftover pizza the next morning: how do you eat it?',
        options: [
          'Cold straight from the fridge box',
          'Crisped in a dry skillet with a lid',
          'Oven at 375°F until the cheese bubbles',
          'Microwave for forty-five seconds',
        ],
        correctIndex: 1,
        note: 'Skillet reheating brings back the crunch in three minutes.',
      },
    ],
  },
  {
    id: 'starter-group-check',
    title: 'How Well Do You Know the Group?',
    description:
      'A classic friendship check covering texting habits, reliability, and who secretly holds the camera roll receipts.',
    category: 'Friendship',
    creatorName: 'FriendCheck Editorial',
    createdAt: '2026-12-09T11:00:00.000Z',
    coverKey: 'hero',
    isStarter: true,
    questions: [
      {
        id: 'gc-1',
        prompt: 'Which texting style feels most accurate?',
        options: [
          'Replies instantly in one crisp sentence',
          'Sends five rapid-fire short bubbles',
          'Three-minute voice note explaining everything',
          'Mentally replies and texts back three days later',
        ],
        correctIndex: 1,
        note: 'Wait for the typing indicator to finish before answering.',
      },
      {
        id: 'gc-2',
        prompt: 'If a friend says "I need to tell you something wild," what happens next?',
        options: [
          'Drop everything and call immediately',
          'Reply with "STOP. TELL ME NOW."',
          'Ask if it is good wild or chaotic wild',
          'Save a spot for coffee tomorrow to hear it in full',
        ],
        correctIndex: 1,
        note: 'The suspense timer starts immediately.',
      },
      {
        id: 'gc-3',
        prompt: 'What gets remembered longest after a great trip together?',
        options: [
          'The expensive dinner we dressed up for',
          'The small detour where everything went sideways',
          'The sunrise walk nobody wanted to wake up for',
          'The board game rematch at midnight',
        ],
        correctIndex: 1,
        note: 'The accidental detours become the stories retold five years later.',
      },
      {
        id: 'gc-4',
        prompt: 'Which photo style ends up being the actual favorite?',
        options: [
          'Crisp portrait in golden-hour lighting',
          'Slightly blurry candid mid-laugh shot',
          'Wide group selfie with everyone squeezing in',
          'Food table photo taken before anyone eats',
        ],
        correctIndex: 1,
        note: 'Real laughter always beats posed perfection.',
      },
      {
        id: 'gc-5',
        prompt: 'Best green flag in a longtime friend?',
        options: [
          'Picks up the conversation like zero time passed',
          'Remembers tiny details like your coffee order',
          'Shows up early when you are moving apartments',
          'Gives honest advice even when it is awkward',
        ],
        correctIndex: 0,
        note: 'Effortless continuity is the truest sign of friendship.',
      },
    ],
  },
];

export const QUESTION_BANK: Omit<QuizQuestion, 'id'>[] = [
  {
    prompt: 'What is my most rewatched comfort movie?',
    options: ['Comedy classic', '90s sci-fi', 'Cozy animated film', 'Heist thriller'],
    correctIndex: 0,
    note: 'I never get tired of quoting it.',
  },
  {
    prompt: 'Pick my non-negotiable morning drink.',
    options: ['Iced latte', 'Black drip coffee', 'Matcha', 'Herbal tea'],
    correctIndex: 1,
    note: 'No talking before the first sip.',
  },
  {
    prompt: 'Where would I book a spontaneous long weekend?',
    options: ['Coastal town', 'Mountain cabin', 'Bustling city', 'Desert road trip'],
    correctIndex: 0,
    note: 'Always near the water if possible.',
  },
  {
    prompt: 'What is my honest airport arrival time?',
    options: ['3 hours early, relaxed', '90 minutes early, breezy', 'Cutting it close at boarding', 'Depends on carry-on only'],
    correctIndex: 1,
    note: 'Just enough time for a coffee near the gate.',
  },
  {
    prompt: 'Which chore do I procrastinate the longest?',
    options: ['Folding laundry', 'Doing the dishes', 'Answering emails', 'Grocery shopping'],
    correctIndex: 0,
    note: 'The chair keeps winning.',
  },
  {
    prompt: 'What is my go-to karaoke song energy?',
    options: ['Power ballad', '2000s pop banger', 'Classic rock anthem', 'Audience member only'],
    correctIndex: 1,
    note: 'Instant crowd sing-along.',
  },
];
