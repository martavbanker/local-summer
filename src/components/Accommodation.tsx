const options = [
  {
    title: 'One-bedroom apartment',
    price: '€2,000',
    features: [
      'A convenient home base, with families staying together in the same building',
      'Additional studios for families who need extra space, starting at €1,295 per week',
      'Limited availability',
    ],
    photos: [
      { file: 'apartment-kitchen', alt: 'Apartment kitchenette, dining table, and sitting area' },
      { file: 'apartment-living-room', alt: 'Apartment living area and doorway to the bedroom' },
    ],
    link: {
      label: 'Explore Costa de la Calma',
      href: 'https://www.google.com/maps/search/?api=1&query=Costa+de+la+Calma%2C+Mallorca',
    },
  },
  {
    title: 'One- and two-bedroom suites',
    price: '€4,000',
    features: [
      'More room for families during their stay',
      'Beach resort with pool access and other hotel amenities',
      'Limited availability',
    ],
    photos: [
      { file: 'suite-terrace', alt: 'Suite terrace overlooking the sea' },
      { file: 'suite-interior', alt: 'Suite living room and adjoining bedroom' },
    ],
    link: {
      label: 'Explore Illetes',
      href: 'https://www.google.com/maps/search/?api=1&query=Illetes%2C+Mallorca',
    },
  },
  {
    title: 'The private villa experience',
    price: '€11,000',
    stay: 'Per villa for a four-week stay',
    description: 'An elevated way to spend the summer with more privacy, space, and amenities.',
    features: [
      '4–6 bedrooms, with the option to share with another family',
      'Private pool at every villa',
      'Spa and fitness facilities at select properties',
      'All within a 15-minute drive of camp',
      'Cleaning included, with a private cook available by arrangement',
    ],
    photos: [
      { file: 'villa-exterior', alt: 'Villa exterior with a pool and views of the surrounding coast' },
      { file: 'villa-bedroom', alt: 'Villa bedroom with floor-to-ceiling windows' },
      { file: 'villa-terrace', alt: 'Covered villa dining terrace overlooking the sea' },
      { file: 'villa-living-room', alt: 'Open-plan villa living room and kitchen' },
    ],
    link: {
      label: 'Enquire about villa options',
      href: 'mailto:alocalsummer@gmail.com?subject=Summer%202027%20villa%20options',
    },
  },
];

export const Accommodation = () => (
  <section
    id="accommodation"
    aria-labelledby="accommodation-title"
    className="scroll-mt-24 border-t border-[#016278]/20 bg-[#F5F0E6] px-4 py-20 sm:px-6 lg:px-8 lg:py-28"
  >
    <div className="mx-auto max-w-6xl space-y-10">
      <h2 id="accommodation-title" className="font-serif text-4xl font-normal text-[#016278] sm:text-6xl">
        Accommodation
      </h2>

      <div className="grid gap-6 lg:grid-cols-3">
        {options.map((option) => (
          <article key={option.title} className="flex min-w-0 flex-col gap-6 rounded-3xl border border-[#016278]/20 bg-[#FDFBF7] p-5 sm:p-6">
            <div className={`grid aspect-[4/3] grid-rows-2 gap-2 overflow-hidden rounded-2xl ${option.photos.length > 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
              {option.photos.map((photo) => (
                <img
                  key={photo.file}
                  src={`/images/accommodation/${photo.file}.webp`}
                  alt={photo.alt}
                  loading="lazy"
                  decoding="async"
                  className="h-full min-h-0 w-full object-cover"
                />
              ))}
            </div>

            <div className="flex flex-1 flex-col gap-3">
              <h3 className="font-serif text-3xl leading-tight text-[#016278] lg:min-h-[2lh]">{option.title}</h3>
              <p className="font-bold text-[#016278]">Starting at {option.price} per week</p>
              {option.stay && <p className="text-sm font-medium text-[#5A5A40]">{option.stay}</p>}
              {option.description && (
                <p className="text-sm leading-relaxed text-[#5A5A40]">{option.description}</p>
              )}
              <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-[#5A5A40]">
                {option.features.map((feature) => <li key={feature}>{feature}</li>)}
              </ul>
              <a href={option.link.href} className="mt-auto self-start pt-2 text-sm font-semibold text-[#016278] underline underline-offset-4">
                {option.link.label}
              </a>
            </div>
          </article>
        ))}
      </div>

      <div className="space-y-3 border-t border-[#016278]/20 pt-8">
        <h3 className="font-serif text-2xl text-[#016278]">How registration works</h3>
        <p className="text-sm leading-relaxed text-[#5A5A40]">
          Registration details will be provided around January 14. Payments are made directly to our hotel partners.
        </p>
      </div>
    </div>
  </section>
);
