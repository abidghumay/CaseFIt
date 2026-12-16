export const places = [
  {
    name: 'Macedonia',
    era: '331 BCE',
    site: 'Gaugamela',
    chapter: 'Before the battle',
    story:
      'On 1 October 331 BCE, Alexander defeated Darius III at Gaugamela. The exact site of the battlefield remains uncertain. Imagine the camp before the march. What would you need to light a tent, keep warm or carry supplies?',
    image: 'collection',
    link: 'https://www.iranicaonline.org/articles/gaugamela-/',
    ref: 'Gaugamela · Encyclopaedia Iranica',
  },
  {
    name: 'Ancient Egypt',
    era: '15th century BCE',
    site: 'Deir el-Bahri',
    chapter: 'Across the Nile',
    story:
      'Each year, a procession brought an image of Amun-Re across the Nile to Hatshepsut’s temple. Enormous statues of the kneeling ruler lined the path on the middle terrace. Look for the contrast between the scale of that architecture and the small objects on display.',
    image: 'egypt',
    link: 'https://www.metmuseum.org/art/collection/search/544449',
    ref: 'Hatshepsut · The Met',
  },
  {
    name: 'Pala Bengal',
    era: '9th century CE',
    site: 'Paharpur',
    chapter: 'A place of learning',
    story:
      'The great monastery at Paharpur was a center of Buddhist learning in Bengal. Its architecture influenced builders as far away as Cambodia. Start with the carved plaque, then look for the same repeating shapes in the brickwork behind it.',
    image: 'bengal',
    link: 'https://whc.unesco.org/en/list/322/',
    ref: 'Paharpur · UNESCO',
  },
];

export const objects = [
  {
    title: 'Bronze lamp',
    material: 'Bronze',
    text: 'Follow the handle from the raised flower to the bird’s head. The bronze curls back toward the flame. When the lamp enters the gallery, only the metal catches the light.',
  },
  {
    title: 'Woven mantle',
    material: 'Textile',
    text: 'The gold thread turns a sharp corner, doubles back and begins again. Trace that rhythm across the folds of the red cloth.',
  },
  {
    title: 'Painted amphora',
    material: 'Ceramic',
    text: 'Look between the two handles. A procession slips around the vessel and out of sight. Which figure would you put at the front of the display?',
  },
  {
    title: 'Perfume flask',
    material: 'Glass',
    text: 'The zigzag band rises and falls around the blue glass. Follow the line to the narrow neck, where the two small handles nearly meet.',
  },
  {
    title: 'Broad collar',
    material: 'Beadwork',
    text: 'Two golden birds face one another across rows of blue and turquoise beads. Notice how the drops along the outer edge extend the curve of the collar.',
  },
  {
    title: 'Lotus cup',
    material: 'Alabaster',
    text: 'Light passes through the thin edges of the petals. Near the foot of the cup the same stone looks almost opaque.',
  },
  {
    title: 'Elephant plaque',
    material: 'Terracotta',
    text: 'A single raised border frames the elephant. Its feet, trunk and beaded decoration cast little shadows against the flat clay.',
  },
  {
    title: 'Palm-leaf manuscript',
    material: 'Palm leaf and wood',
    text: 'Fine lines along the edge reveal the individual leaves. Two red cords hold the bundle between carved wooden covers.',
  },
  {
    title: 'Votive stupa',
    material: 'Bronze',
    text: 'Trace the profile from the stepped base to the narrow finial. The same circular form repeats at a smaller scale with each tier.',
  },
].map(({ title, material, text }, index) => ({
  title,
  material,
  text,
  place: places[Math.floor(index / 3)]!,
  index,
}));
