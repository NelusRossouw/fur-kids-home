/* The areas we serve: province > town or city > suburb.

   This file is the website's copy of the provinces, towns and suburbs
   tables in Supabase. The forms and the "Our sitters" page use it straight
   away, then js/areas.js swaps in the live list from Supabase when it can,
   so a town you add in the database shows up without a code change.

   To add a town or suburb: add it here AND run the SQL insert (see
   supabase/migrations/20261129b_service_areas.sql). To open another
   province later: set active: true on it and add its towns.

   Slugs are lower-case with dashes and never change once used: bookings
   and sitter applications store them. Suburb slugs are unique across the
   whole country, so later suburbs with a common name get the town in front
   (for example "mthatha-southernwood"). */
window.FKH_AREAS = {
  provinces: [
    { code: "eastern-cape",  name: "Eastern Cape",  active: true },
    { code: "western-cape",  name: "Western Cape",  active: false },
    { code: "northern-cape", name: "Northern Cape", active: false },
    { code: "free-state",    name: "Free State",    active: false },
    { code: "kwazulu-natal", name: "KwaZulu-Natal", active: false },
    { code: "gauteng",       name: "Gauteng",       active: false },
    { code: "north-west",    name: "North West",    active: false },
    { code: "mpumalanga",    name: "Mpumalanga",    active: false },
    { code: "limpopo",       name: "Limpopo",       active: false }
  ],

  // district: the metro or district municipality, used to group the lists.
  towns: [
    // Nelson Mandela Bay
    { slug: "gqeberha", name: "Gqeberha", province: "eastern-cape", district: "Nelson Mandela Bay" },
    { slug: "kariega", name: "Kariega", province: "eastern-cape", district: "Nelson Mandela Bay" },
    { slug: "despatch", name: "Despatch", province: "eastern-cape", district: "Nelson Mandela Bay" },
    // Buffalo City
    { slug: "east-london", name: "East London", province: "eastern-cape", district: "Buffalo City" },
    { slug: "qonce", name: "Qonce (King William's Town)", province: "eastern-cape", district: "Buffalo City" },
    { slug: "bhisho", name: "Bhisho", province: "eastern-cape", district: "Buffalo City" },
    { slug: "mdantsane", name: "Mdantsane", province: "eastern-cape", district: "Buffalo City" },
    // Sarah Baartman
    { slug: "jeffreys-bay", name: "Jeffreys Bay", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "st-francis-bay", name: "St Francis Bay", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "cape-st-francis", name: "Cape St Francis", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "humansdorp", name: "Humansdorp", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "hankey", name: "Hankey", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "patensie", name: "Patensie", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "kareedouw", name: "Kareedouw", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "makhanda", name: "Makhanda (Grahamstown)", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "port-alfred", name: "Port Alfred", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "kenton-on-sea", name: "Kenton-on-Sea", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "bushmans-river-mouth", name: "Bushmans River Mouth", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "bathurst", name: "Bathurst", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "alexandria", name: "Alexandria", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "kirkwood", name: "Kirkwood", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "addo", name: "Addo", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "graaff-reinet", name: "Graaff-Reinet", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "somerset-east", name: "Somerset East (KwaNojoli)", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "cradock", name: "Cradock (Nxuba)", province: "eastern-cape", district: "Chris Hani" },
    { slug: "aberdeen", name: "Aberdeen", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "jansenville", name: "Jansenville", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "willowmore", name: "Willowmore", province: "eastern-cape", district: "Sarah Baartman" },
    { slug: "steytlerville", name: "Steytlerville", province: "eastern-cape", district: "Sarah Baartman" },
    // Amathole
    { slug: "butterworth", name: "Butterworth (Gcuwa)", province: "eastern-cape", district: "Amathole" },
    { slug: "dutywa", name: "Dutywa", province: "eastern-cape", district: "Amathole" },
    { slug: "stutterheim", name: "Stutterheim", province: "eastern-cape", district: "Amathole" },
    { slug: "komga", name: "Komga", province: "eastern-cape", district: "Amathole" },
    { slug: "kei-mouth", name: "Kei Mouth", province: "eastern-cape", district: "Amathole" },
    { slug: "morgan-bay", name: "Morgan Bay", province: "eastern-cape", district: "Amathole" },
    { slug: "cintsa", name: "Cintsa", province: "eastern-cape", district: "Amathole" },
    { slug: "fort-beaufort", name: "Fort Beaufort", province: "eastern-cape", district: "Amathole" },
    { slug: "alice", name: "Alice", province: "eastern-cape", district: "Amathole" },
    { slug: "hogsback", name: "Hogsback", province: "eastern-cape", district: "Amathole" },
    { slug: "adelaide", name: "Adelaide", province: "eastern-cape", district: "Amathole" },
    { slug: "bedford", name: "Bedford", province: "eastern-cape", district: "Amathole" },
    { slug: "peddie", name: "Peddie", province: "eastern-cape", district: "Amathole" },
    { slug: "cathcart", name: "Cathcart", province: "eastern-cape", district: "Amathole" },
    // Chris Hani
    { slug: "komani", name: "Komani (Queenstown)", province: "eastern-cape", district: "Chris Hani" },
    { slug: "middelburg-ec", name: "Middelburg", province: "eastern-cape", district: "Chris Hani" },
    { slug: "molteno", name: "Molteno", province: "eastern-cape", district: "Chris Hani" },
    { slug: "tarkastad", name: "Tarkastad", province: "eastern-cape", district: "Chris Hani" },
    { slug: "cofimvaba", name: "Cofimvaba", province: "eastern-cape", district: "Chris Hani" },
    { slug: "ngcobo", name: "Ngcobo", province: "eastern-cape", district: "Chris Hani" },
    { slug: "khowa", name: "Khowa (Elliot)", province: "eastern-cape", district: "Chris Hani" },
    // Joe Gqabi
    { slug: "aliwal-north", name: "Aliwal North", province: "eastern-cape", district: "Joe Gqabi" },
    { slug: "burgersdorp", name: "Burgersdorp", province: "eastern-cape", district: "Joe Gqabi" },
    { slug: "lady-grey", name: "Lady Grey", province: "eastern-cape", district: "Joe Gqabi" },
    { slug: "barkly-east", name: "Barkly East", province: "eastern-cape", district: "Joe Gqabi" },
    { slug: "maclear", name: "Maclear", province: "eastern-cape", district: "Joe Gqabi" },
    { slug: "ugie", name: "Ugie", province: "eastern-cape", district: "Joe Gqabi" },
    { slug: "sterkspruit", name: "Sterkspruit", province: "eastern-cape", district: "Joe Gqabi" },
    // OR Tambo
    { slug: "mthatha", name: "Mthatha", province: "eastern-cape", district: "OR Tambo" },
    { slug: "port-st-johns", name: "Port St Johns", province: "eastern-cape", district: "OR Tambo" },
    { slug: "coffee-bay", name: "Coffee Bay", province: "eastern-cape", district: "OR Tambo" },
    { slug: "lusikisiki", name: "Lusikisiki", province: "eastern-cape", district: "OR Tambo" },
    { slug: "libode", name: "Libode", province: "eastern-cape", district: "OR Tambo" },
    { slug: "mqanduli", name: "Mqanduli", province: "eastern-cape", district: "OR Tambo" },
    { slug: "tsolo", name: "Tsolo", province: "eastern-cape", district: "OR Tambo" },
    { slug: "qumbu", name: "Qumbu", province: "eastern-cape", district: "OR Tambo" },
    { slug: "flagstaff", name: "Flagstaff", province: "eastern-cape", district: "OR Tambo" },
    // Alfred Nzo
    { slug: "matatiele", name: "Matatiele", province: "eastern-cape", district: "Alfred Nzo" },
    { slug: "mount-ayliff", name: "Mount Ayliff", province: "eastern-cape", district: "Alfred Nzo" },
    { slug: "mount-frere", name: "Mount Frere", province: "eastern-cape", district: "Alfred Nzo" },
    { slug: "mbizana", name: "Mbizana", province: "eastern-cape", district: "Alfred Nzo" }
  ],

  // Suburbs, for the larger towns. A town without suburbs here is covered
  // as a whole: owners just type their area if they want to.
  suburbs: [
    // Gqeberha (the six launch suburbs keep their original slugs)
    { slug: "walmer", name: "Walmer", town: "gqeberha" },
    { slug: "summerstrand", name: "Summerstrand", town: "gqeberha" },
    { slug: "mill-park", name: "Mill Park", town: "gqeberha" },
    { slug: "lovemore-heights", name: "Lovemore Heights", town: "gqeberha" },
    { slug: "sunridge-park", name: "Sunridge Park", town: "gqeberha" },
    { slug: "charlo", name: "Charlo", town: "gqeberha" },
    { slug: "humewood", name: "Humewood", town: "gqeberha" },
    { slug: "south-end", name: "South End", town: "gqeberha" },
    { slug: "gqeberha-central", name: "Central", town: "gqeberha" },
    { slug: "richmond-hill", name: "Richmond Hill", town: "gqeberha" },
    { slug: "newton-park", name: "Newton Park", town: "gqeberha" },
    { slug: "westering", name: "Westering", town: "gqeberha" },
    { slug: "linkside", name: "Linkside", town: "gqeberha" },
    { slug: "kabega-park", name: "Kabega Park", town: "gqeberha" },
    { slug: "framesby", name: "Framesby", town: "gqeberha" },
    { slug: "cotswold", name: "Cotswold", town: "gqeberha" },
    { slug: "fernglen", name: "Fernglen", town: "gqeberha" },
    { slug: "greenacres", name: "Greenacres", town: "gqeberha" },
    { slug: "parsons-hill", name: "Parsons Hill", town: "gqeberha" },
    { slug: "mount-pleasant", name: "Mount Pleasant", town: "gqeberha" },
    { slug: "lorraine", name: "Lorraine", town: "gqeberha" },
    { slug: "theescombe", name: "Theescombe", town: "gqeberha" },
    { slug: "fairview", name: "Fairview", town: "gqeberha" },
    { slug: "mangold-park", name: "Mangold Park", town: "gqeberha" },
    { slug: "kragga-kamma", name: "Kragga Kamma", town: "gqeberha" },
    { slug: "seaview", name: "Seaview", town: "gqeberha" },
    { slug: "schoenmakerskop", name: "Schoenmakerskop", town: "gqeberha" },
    { slug: "sardinia-bay", name: "Sardinia Bay", town: "gqeberha" },
    { slug: "rowallan-park", name: "Rowallan Park", town: "gqeberha" },
    { slug: "algoa-park", name: "Algoa Park", town: "gqeberha" },
    { slug: "sherwood", name: "Sherwood", town: "gqeberha" },
    { slug: "bluewater-bay", name: "Bluewater Bay", town: "gqeberha" },
    { slug: "blue-horizon-bay", name: "Blue Horizon Bay", town: "gqeberha" },
    { slug: "bethelsdorp", name: "Bethelsdorp", town: "gqeberha" },
    { slug: "gelvandale", name: "Gelvandale", town: "gqeberha" },
    { slug: "malabar", name: "Malabar", town: "gqeberha" },
    { slug: "motherwell", name: "Motherwell", town: "gqeberha" },
    { slug: "new-brighton", name: "New Brighton", town: "gqeberha" },
    { slug: "kwazakhele", name: "KwaZakhele", town: "gqeberha" },
    { slug: "kwadwesi", name: "KwaDwesi", town: "gqeberha" },
    // Kariega
    { slug: "kariega-central", name: "Central", town: "kariega" },
    { slug: "fairbridge-heights", name: "Fairbridge Heights", town: "kariega" },
    { slug: "vanes-estate", name: "Vanes Estate", town: "kariega" },
    { slug: "penford", name: "Penford", town: "kariega" },
    { slug: "kamesh", name: "Kamesh", town: "kariega" },
    { slug: "rosedale-kariega", name: "Rosedale", town: "kariega" },
    { slug: "kwanobuhle", name: "KwaNobuhle", town: "kariega" },
    // East London
    { slug: "east-london-central", name: "Central", town: "east-london" },
    { slug: "vincent", name: "Vincent", town: "east-london" },
    { slug: "berea-el", name: "Berea", town: "east-london" },
    { slug: "nahoon", name: "Nahoon", town: "east-london" },
    { slug: "beacon-bay", name: "Beacon Bay", town: "east-london" },
    { slug: "gonubie", name: "Gonubie", town: "east-london" },
    { slug: "quigney", name: "Quigney", town: "east-london" },
    { slug: "southernwood-el", name: "Southernwood", town: "east-london" },
    { slug: "selborne", name: "Selborne", town: "east-london" },
    { slug: "bonnie-doon", name: "Bonnie Doon", town: "east-london" },
    { slug: "abbotsford", name: "Abbotsford", town: "east-london" },
    { slug: "baysville", name: "Baysville", town: "east-london" },
    { slug: "dorchester-heights", name: "Dorchester Heights", town: "east-london" },
    { slug: "cambridge", name: "Cambridge", town: "east-london" },
    { slug: "amalinda", name: "Amalinda", town: "east-london" },
    { slug: "haven-hills", name: "Haven Hills", town: "east-london" },
    { slug: "stirling", name: "Stirling", town: "east-london" },
    { slug: "bunkers-hill", name: "Bunkers Hill", town: "east-london" },
    { slug: "sunnyridge", name: "Sunnyridge", town: "east-london" },
    { slug: "kidds-beach", name: "Kidd's Beach", town: "east-london" },
    // Mthatha
    { slug: "mthatha-central", name: "Central", town: "mthatha" },
    { slug: "northcrest", name: "Northcrest", town: "mthatha" },
    { slug: "mthatha-southernwood", name: "Southernwood", town: "mthatha" },
    { slug: "fort-gale", name: "Fort Gale", town: "mthatha" },
    { slug: "ikwezi", name: "Ikwezi", town: "mthatha" },
    { slug: "mthatha-hillcrest", name: "Hillcrest", town: "mthatha" },
    { slug: "ncambedlana", name: "Ncambedlana", town: "mthatha" },
    // Makhanda
    { slug: "makhanda-central", name: "Central", town: "makhanda" },
    { slug: "sunnyside-makhanda", name: "Sunnyside", town: "makhanda" },
    { slug: "oatlands", name: "Oatlands", town: "makhanda" },
    { slug: "somerset-heights", name: "Somerset Heights", town: "makhanda" },
    { slug: "west-hill", name: "West Hill", town: "makhanda" },
    { slug: "fort-england", name: "Fort England", town: "makhanda" },
    // Jeffreys Bay
    { slug: "jeffreys-bay-central", name: "Central", town: "jeffreys-bay" },
    { slug: "wavecrest", name: "Wavecrest", town: "jeffreys-bay" },
    { slug: "aston-bay", name: "Aston Bay", town: "jeffreys-bay" },
    { slug: "paradise-beach", name: "Paradise Beach", town: "jeffreys-bay" },
    { slug: "kabeljous", name: "Kabeljous", town: "jeffreys-bay" },
    { slug: "noorsekloof", name: "Noorsekloof", town: "jeffreys-bay" },
    { slug: "c-place", name: "C-Place", town: "jeffreys-bay" },
    { slug: "pellsrus", name: "Pellsrus", town: "jeffreys-bay" }
  ]
};
