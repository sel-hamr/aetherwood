/** Every number that shapes the feel of the race. SI units, accelerations per unit of mass. */
export const TUNE = {
  step: 1 / 120,
  gravity: 9.81,

  /** Engine and drag: top level speed is sqrt(thrust / drag). */
  thrust: 11.5,
  boostThrust: 25,
  drag: 0.00185,
  brakeDrag: 0.0042,
  inducedDrag: 0.0021,
  slipstreamDrag: 0.32,
  groundEffectDrag: 0.12,
  /** Extra thrust off the grid. */
  launchThrust: 26,
  perfectLaunchThrust: 42,
  launchTime: 1.7,

  /** Wing: lift grows with speed and slip angle up to a load limit. */
  grip: 0.046,
  gripFloor: 1.7,
  maxLift: 50,
  brakeLift: 1.3,
  maxYawRate: 1.2,
  brakeYawRate: 1.65,
  /** Share of a small heading error that a centred stick removes per second. */
  headingTrim: 0.7,
  maxPitchRate: 1.35,
  maxClimb: 0.9,
  maxBank: 1.22,
  groundEffectHeight: 7,
  groundEffectPush: 34,

  /** Boost reserve per second or per event. */
  boostDrain: 0.235,
  boostIgnite: 0.12,
  regen: 0.042,
  slipstreamCharge: 0.13,
  ringCharge: 0.16,
  perfectRingCharge: 0.27,
  nearMissCharge: 0.14,
  startCharge: 0.5,

  rollTime: 0.62,
  rollCooldown: 0.45,
  rollImpulse: 30,

  /** Bodies. The rider's position is the deck; the body sphere sits higher and reaches from under the deck to the hood. */
  radius: 1.2,
  bodyHeight: 0.6,
  riderRadius: 1.75,
  /** Share of the impact speed that comes back from a hard blow, a scrape and the sea. */
  bounce: 0.3,
  scrapeBounce: 0.12,
  skip: 0.22,
  /** Friction of the glider on stone and on water. */
  friction: 0.2,
  waterFriction: 0.07,
  /** Rider and glider together, and their resistance to being turned. */
  riderMass: 420,
  riderInertia: 1600,
  riderBounce: 0.4,
  riderFriction: 0.6,
  wingSpan: 2.1,
  wingThickness: 0.35,
  /** The standing rider for loose stones: a pill from the knees to the shoulders, in metres above the deck. */
  torso: 0.6,
  legs: 0.35,
  shoulders: 1.4,
  /** Seconds in which a nose thrown off its heading comes back. */
  twistFade: 0.2,
  crashSpeed: 14,
  scrapeSpeed: 5,
  /** After a hard crash the engine gives everything until this speed is reached, for at most so many seconds. */
  pushOff: 28,
  pushThrust: 38,
  pushTime: 1.1,
  lanternBlow: 20,
  lanternReturn: 5,
  lanternScale: 1.25,

  /** Loose stones: a floating one falls once it moves faster than liftLoss; pilots avoid those heavier than stoneFear. */
  liftLoss: 3.5,
  stoneBounce: 0.3,
  stoneFriction: 0.5,
  stoneFear: 15,
  /** Pull of the air behind a glider, pressure of a gust and of a bursting flare. */
  wash: 48,
  gustPressure: 15000,
  flarePressure: 26000,
  flareBlast: 13,

  /** Rough air: near walls, at the edge of a wake, and in the gusts of a storm. Accelerations. */
  roughness: 7,
  roughReach: 6,
  stormGust: 12,

  slipstreamReach: 48,
  nearMissReach: 5,
  nearMissSpeed: 50,

  /** Powers. */
  mercy: 4,
  spared: 0.9,
  gustReach: 55,
  gustPush: 24,
  wardTime: 6,
  flareSpeed: 165,
  flareTurn: 1.7,
  flareReach: 340,
  flareLife: 4.5,
  relicReach: 5.5,
  relicReturn: 9,

  /** Orbs: how close a rider must come, seconds until they are back, and what a full store gives to the reserve instead. */
  orbReach: 6,
  orbReturn: 2.5,
  orbCharge: 0.35,
  /** Seconds in which a press waits for a rider who cannot use it yet, and safety from thunder and frost after either has passed. */
  askTime: 0.4,
  immunity: 6,

  /** Surge: the engine holds this speed, with a kick at the start; the wing pulls and the nose turns so many times harder. */
  surgeTime: 4,
  surgeSpeed: 150,
  surgeBrakeSpeed: 105,
  surgeThrust: 130,
  surgeKick: 16,
  surgeLift: 3.3,
  /** Share of the way to the route ahead that the nose finds by itself per second. */
  surgeTrim: 3.2,
  /** A blow harder than this ends it. */
  surgeBreak: 42,

  /** Thunder: seconds from the key to the bolt, its reach, the throw and the share of speed that is left. */
  thunderDelay: 0.35,
  thunderRadius: 80,
  thunderThrow: 17,
  thunderKeep: 0.5,
  /** What the bolt gives to the reserve of the caster. */
  thunderCharge: 0.5,
  thunderPressure: 22000,
  shockTime: 1.5,
  /** Seconds in which loose stones cannot touch the caster after the bolt. */
  thunderClear: 1.5,

  /** Gate: seconds of flight to it, its distance at least, metres it leaps, and its size. */
  gateTime: 0.5,
  gateNear: 14,
  gateReach: 320,
  gateRadius: 7,
  gatePush: 7,
  gateSlowest: 50,
  /** Pull towards the middle and damping of the drift across. */
  gatePull: 70,
  gateHold: 14,
  /** Seconds it waits for its rider, and seconds without contacts after the exit. */
  gateWait: 1.6,
  gateGrace: 0.4,
  /** It never leads over the finish: it ends so many metres before it, and stays shut when less than the second number is won. */
  gateBeforeFinish: 60,
  gateLeast: 130,

  /** Frost: seconds in the ice, how much one tap breaks and all taps together, and how a frozen rider slows and drifts. */
  frostTime: 3,
  frostTap: 0.13,
  frostTaps: 1,
  frostSlow: 0.32,
  frostDrift: 4,
  /** Thrust that a thawed engine adds, fading like that of the launch. */
  thawThrust: 44,
  frontSpeed: 260,
  frontPush: 190,
  blizzardTime: 5,

  /** Rivals leave the player alone for so many seconds after an ability of theirs, and call a blizzard this seldom. */
  peace: 18,
  blizzardRest: 50,

  /** Knockout: seconds of peace at the start, seconds per lap to spread the drops over, and limits for the time between two. */
  knockoutGrace: 14,
  knockoutLap: 72,
  knockoutLeast: 5,
  knockoutMost: 30,
  /** Seconds a rival who is out stays in the sky. */
  leaveTime: 5,
  /** The hazards of every trial start at this moment of their clock. */
  trialClock: 60,

  /** Rules. */
  farNotice: 95,
  farRecover: 175,
  ringTube: 1.3,
  /** Size of the light wave after a ring, at its start. */
  waveRadius: 9,
} as const;
