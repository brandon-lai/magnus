//! The generated field: 3,200 amateur golfers, each with a name, a swing, a game and a
//! starting place on the ladder. Built from one seed, so the browser and the server build
//! the same field to the bit.
//!
//! Names combine a given name and a family name from the same country, at random.
//! Random combination can land on a real professional's name ("Scott Brown" is a real
//! tour pro), so every candidate is checked against `BLOCKLIST` and redrawn on a match.
//! The list holds current and famous professionals and the PRD's example player.
//!
//! Abilities are scoring numbers, not ratings. `skill` is a golfer's mean score against
//! par on a championship setup. `spread` is the round-to-round standard deviation. Both
//! are modelling choices, not measurements: about 3 strokes of spread for a low
//! handicap, tightening with skill, gives 72-hole amateur leaderboards whose winning
//! scores and cut lines look like real ones.

use crate::rng::{seed_of, Rng};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

pub const FIELD_SIZE: usize = 3200;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum Tier {
    /// 13–18, playing local, state and national junior events.
    Junior,
    /// 18–23, on a university team.
    College,
    /// 18–24, top amateurs outside college golf.
    Elite,
    /// 25 and over, amateurs with careers off the course.
    MidAm,
    /// Unranked members who fill club championships and county amateurs, 15 to 64. They come
    /// from one country (the player's) and play only local events. See `club`.
    Club,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Miss {
    Hook,
    Slice,
    Thin,
    Heavy,
    Push,
    Pull,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Golfer {
    pub id: u32,
    pub first: String,
    pub last: String,
    pub country: String,
    pub age: u32,
    pub tier: Tier,
    /// Mean score against par on a championship setup (lower is better).
    pub skill: f64,
    /// Round-to-round standard deviation, strokes.
    pub spread: f64,
    /// Driver club speed, mph.
    pub speed: f64,
    /// Backswing time over downswing time (tour players sit near 3.0).
    pub tempo: f64,
    pub miss: Miss,
    /// 0–1: how little pressure widens the spread.
    pub composure: f64,
}

impl Golfer {
    pub fn name(&self) -> String {
        format!("{} {}", self.first, self.last)
    }
}

/// Given names and family names by country. Within-country pairs only: a Korean given
/// name on a Scottish surname would read as generated.
const NAMES: &[(&str, &str, &str)] = &[
    (
        "United States",
        "Ryan Tyler Cole Mason Drew Garrett Brady Logan Caleb Owen Wyatt Carter Grant Reid Chase Parker Bennett Hayes Jared Spencer Trevor Colby Nolan Landon Brooks Austin Blake Derek Evan Graham Hunter Connor Dalton Gavin Jackson Reese Sawyer Tanner Wesley Zane Michael Chris",
        "Whitfield Harlan Pruitt Calloway Brandt Hollis Mercer Danforth Ashby Kessler Lowery Whitaker Sumner Garrison Pickett Ridley Stroud Talbert Vance Winslow Easley Gentry Hadley Kimbrough Lockhart Marlow Overton Prescott Raines Sutter Tolliver Upchurch Wheeler Yancey Brower Crandall Dunaway Fenwick Goforth Holloway Thompson Moore Palmer Kirk Walker Hughes",
    ),
    (
        "England",
        "Oliver Harry Alfie Joe Charlie Archie Freddie Tom Ben Jack Sam Will George Max Toby Henry Rory Josh Luke Dan Ollie Ed Callum Kieran",
        "Ashworth Bramall Catterall Dinsdale Eckersley Fairclough Gledhill Holroyd Ingham Kershaw Lister Marsden Netherwood Ormerod Pilling Rawcliffe Sowerby Thewlis Uttley Whiteley Ackroyd Birtwistle Clegg Haworth Moorhouse Sugden Lewis Wood Fisher Parry",
    ),
    (
        "Scotland",
        "Euan Calum Fraser Lewis Ruaridh Finlay Angus Hamish Murray Craig Ross Struan Lachlan Alasdair Iain Gregor Ewan Kyle",
        "Buchanan Drummond Galbraith Lennox Menzies Ogilvie Rennie Strachan Urquhart Wishart Cunningham Dalgleish Forsyth Gillies Kinnaird Lindsay Moffat Pitcairn Sinclair Tulloch Hill Forrest Law",
    ),
    (
        "Ireland",
        "Conor Cian Darragh Eoin Fionn Oisin Ronan Seamus Tadhg Cathal Donal Niall Padraig Shane Diarmuid Ciaran",
        "Brennan Cullinan Donnelly Fahy Geraghty Hennessy Kinsella Lenihan McGettigan Nolan O'Driscoll Phelan Quinlivan Rooney Sheehy Tierney Whelan Moloney Power",
    ),
    (
        "Australia",
        "Lachlan Mitchell Jayden Kurt Brodie Hamish Darcy Riley Jett Kane Tate Beau Fletcher Harrison Cooper Hudson Angus Bailey Callum Declan Flynn Lincoln Marcus Nate Lucas Cameron",
        "Pemberton Coulthard Maddern Trethowan Penhaligon Blackwood Dunstan Gillespie Kerslake Mortlock Quayle Rowntree Stribling Treloar Woolcock Yeates Ashton Bellchambers Cotterill Dyason Herbert Davis",
    ),
    (
        "South Africa",
        "Pieter Jaco Wian Ruan Dewald Hendrik Kobus Neil Zander Dylan Ethan Thabo Sipho Lwazi",
        "Steenkamp Visagie Oosthuysen Kriel Nortje Pretorius Swanepoel Viljoen Botha Coetzer Malan Dlamini Mokoena Ndlovu Grobler Theron",
    ),
    (
        "Japan",
        "Haruto Sota Yuto Riku Kaito Ren Yuma Takeru Daiki Kosei Shun Hayato Tsubasa Ryusei Ryo Takumi Keita Yuki Kenta Naoki",
        "Takahashi Inoue Kimura Hayashi Shimizu Yamazaki Mori Ikeda Hashimoto Ishii Ogawa Okada Fujiwara Nishimura Sakamoto Aoyama Ishikawa Kanaya Nakajima Matsuda Kondo",
    ),
    (
        "Korea",
        "Minjun Seojun Dohyun Jiho Junwoo Hyunwoo Gunwoo Woojin Seungmin Taeyang Jaewon Siwoo Seonghyeon Jihun Yejun Joonho Sungmin Hajun Eunwoo Dongha",
        "Park Choi Jung Kang Yoon Jang Lim Han Oh Seo Shin Kwon Hwang Song Kim Lee Cho Baek",
    ),
    (
        "Sweden",
        "Elias Hugo Oscar Viggo Axel Ludde Albin Filip Melker Isak Anton Linus",
        "Lindqvist Bergstrand Sjoberg Wallin Ekdahl Hedlund Almqvist Nordgren Forsell Lundholm Granlund Westerberg",
    ),
    (
        "Spain",
        "Alejandro Pablo Hugo Mario Alvaro Diego Iker Unai Javier Sergio Marcos Adrian",
        "Etxeberria Iturralde Aranguren Zubizarreta Montalvo Villaverde Cifuentes Arrieta Echeverri Larrinaga Sarasola Urquiza",
    ),
    (
        "Canada",
        "Liam Noah Ethan Owen Carson Brayden Kieran Declan Colton Dawson Tristan Mathieu",
        "Lachance Tremblay Ouellette Gauthier Beaulieu MacKinnon McAllister Fitzsimmons Robichaud Thibodeau Desjardins Laflamme",
    ),
    (
        "Argentina",
        "Mateo Santino Bautista Thiago Joaquin Tomas Valentin Agustin Franco Lautaro",
        "Bustamante Echenique Ferreyra Ibarguren Lucero Ocampo Quiroga Saavedra Villafane Zabala",
    ),
    (
        "Germany",
        "Lukas Jonas Felix Moritz Niklas Paul Jannik Tobias Leon Florian",
        "Brandauer Eichhorn Falkenberg Hollmann Kretschmer Lindemann Oberholzer Riedel Steinbach Wendland",
    ),
    (
        "New Zealand",
        "Nikau Tane Ari Kahu Fraser Hamish Corban Taine Ollie Jed",
        "Rangihuna Tapsell Whatuira Mackintosh Dunlop Fairbairn Haddow Kerridge Pomare Te Kani",
    ),
    (
        "Denmark",
        "Magnus Emil Frederik Mikkel Rasmus Kasper Mads Anders Jeppe Oliver",
        "Vestergaard Kjaersgaard Damgaard Norgaard Ostergaard Holmgaard Skovgaard Bundgaard Lykkegaard Thygesen",
    ),
];

/// More names, for club golfers only. The short lists above are nearly used up by the ranked
/// field (Germany's ten by ten has 95 ranked golfers in it), and a club runs from juniors to
/// members in their sixties, so these lean toward an older generation's names. Most of a
/// local board is club golfers, so the family names run long, or one county amateur would
/// have three of a name in its top ten. They're kept apart so the ranked field, and every
/// save that names it, stays exactly as it was.
const CLUB_NAMES: &[(&str, &str, &str)] = &[
    (
        "United States",
        "Mike Greg Todd Kevin Mark Rick Doug Dale Rodney Randy Darrell Russell Wade",
        "Ballard Beckett Akins Bowman Dobbs Burkett Carver Chambers Childress Grissom Crowder Dunagan Farris Fleming Gaines Garner Goodwin Griggs Rountree Hatcher Hendrix Hinton Holcomb Hutchins Gwinn Hagood Keller Kinard Lawson Ledford McBride Medlin Merritt Norris Odom Oakley Pender Mabry Pollard Puckett Rankin Riddle Roper Rowland Sandlin Pettway Shipp Sizemore Starnes Swain Tidwell Nesbitt Truitt Underwood Waddell Weathers Whitlock Womack Burris Cantrell",
    ),
    (
        "England",
        "Gary Steve Neil Paul Ian Nigel Stuart Darren Russell Lee Wayne Graham",
        "Bowes Kenyon Dawber Entwistle Fothergill Greenhalgh Hargreaves Ibbotson Atherton Barraclough Bottomley Crabtree Dyson Firth Grimshaw Halstead Hepworth Holdsworth Illingworth Hinchliffe Kitching Lumb Mellor Murgatroyd Pickles Ramsden Shackleton Sutcliffe Tattersall Whitworth",
    ),
    (
        "Scotland",
        "Malcolm Douglas Hector Torquil Innes Stewart Graeme Duncan Archie Dougal Rory Jamie Ranald",
        "Abernethy Baird Cairns Dunbar Fyfe Guthrie Kerr Lamont Aitken Balfour Christie Crichton Cowan Doig Erskine Fairlie Gilchrist Lumsden Imrie Johnstone Kirkwood Learmonth McAlpine Nicol Ogston Paterson Rae Shearer Tennant Wylie",
    ),
    (
        "Ireland",
        "Brendan Colm Rian Dermot Eamon Fergal Gearoid Ultan Liam Mairtin Ruairi Odhran Tomas Cillian",
        "Boylan Carrigan Delaney Fogarty Mangan Keogh Dineen Mulcahy Nagle Prendergast Twomey Ahern Barrett Corrigan Cronin Egan Flanagan Hurley Kavanagh Kehoe Lally Madden McNamara Mullins O'Keeffe O'Mahony Quigley Regan Scanlon Tracey Walsh Lyons",
    ),
    (
        "Australia",
        "Craig Shane Glenn Brett Wayne Darren Troy Jarrod",
        "Abbott Brimble Cosgrove Delahunty Eggins Fairweather Hockley Jarvis Kilpatrick Loveday McCubbin Nankervis Ashcroft Barnett Bilson Cundy Dawes Ellery Fennell Gorringe Hawkes Ingham Kirkby Lethbridge Mewett Noakes Ogden Pascoe Rodda Sarre Tonkin Tregenza",
    ),
    (
        "Japan",
        "Akira Takashi Kazuya Masato Satoru Tetsuya Yusuke Shota Kohei Tatsuya Hiroki Daisuke",
        "Arai Endo Fukuda Goto Hirano Kubota Kumagai Nomura Sasaki Tamura Ueda Aoyagi Chiba Doi Fujimoto Hamada Hattori Ishida Kato Nakano Kudo Matsumoto Miura Kawaguchi Noguchi Ota Sekine Sugiyama Takeda Yokoyama Wada",
    ),
    (
        "Korea",
        "Sanghoon Kyuhwan Donghyun Youngjin Hyunsoo Taewoo Sangwoo Jiwon Hyungjun Wonjae Joonseo Inho Kyungmin Jaesung Seungho Byungchul Youngsoo Chulmin",
        "Yoo Moon Jeon Bae Ryu Nam Ha Yang Hong Ko Son Byun Chung Ahn",
    ),
    (
        "Sweden",
        "Johan Magnus Fredrik Mattias Henrik Anders Peter Mikael Jonas Per Erik Gustav Nils Karl Olle Emil Sixten Ture",
        "Ahlgren Berglund Dahlberg Engstrom Fagerlund Hellstrom Isaksson Jonsson Lindgren Malmberg Nyberg Ostlund Rydell Sandberg Torstensson Wennberg Akesson Holmberg Akerlund Bergkvist Dahlgren Eklund Fransson Hagstrom Holmqvist Lindblad Lofgren Norberg Rosengren Sjostrand Strandberg Wahlgren Ostberg",
    ),
    (
        "Spain",
        "Jorge Carlos Manuel Raul Ignacio Ruben Gonzalo Fernando Inigo Xabier Aitor Mikel Jon Asier Borja Daniel Rafael Luis",
        "Agirre Beristain Elorza Garmendia Goikoetxea Ibarguen Lizarraga Mendizabal Olaizola Ormaetxea Barandiaran Larrea Azpiazu Altuna Ezkurra Etxaniz Salaberria Unanue Iriondo Zabalza Delgado Vidal Sagasti Lasarte Pascual Ibarra Elizondo Lozano Cano Prieto",
    ),
    (
        "Canada",
        "Marc Luc Pierre Denis Guy Andre Steve Dave Kevin Darren Shawn Jeff Rob Gord Ian Doug Jean Yannick",
        "Lapierre Cormier Lavoie Fortin Belanger Pelletier Levesque Bergeron Cote Morin Poirier Leblanc Fraser Campbell MacLeod Sinclair Arsenault Doucet Gaudreault Brennan Chisholm Dunphy Fitzgerald Gillis Hebert MacDonald MacIsaac McNeil Murchison Paquette Proulx Simard Theriault",
    ),
    (
        "Argentina",
        "Facundo Nicolas Martin Federico Gonzalo Ignacio Maximiliano Ezequiel Leandro Matias Esteban Diego Pablo Hernan Ramiro Gaston Osvaldo Emiliano Andres Juan",
        "Aguirre Benitez Cardozo Galvan Escalante Arce Godoy Herrera Juarez Ledesma Maidana Navarro Olmedo Paz Rios Sosa Toledo Vera Bravo Sarmiento Alvarez Barrios Cabral Cuello Figueroa Lucena Moyano Pereyra Ponce Rojas Suarez Villalba",
    ),
    (
        "Germany",
        "Thomas Stefan Andreas Matthias Christian Markus Rainer Jan Sebastian Daniel Philipp Maximilian Julian Fabian Dominik Sven Uwe Jens Dirk Holger",
        "Achterberg Bachmann Dreyer Ebert Fiedler Haberland Hartwig Jaeckel Kessler Lorenz Mahler Nagel Pfeiffer Rademacher Seidel Thiele Vogt Wagner Ziegler Wiegand Albrecht Baumann Engel Franke Graf Hoffmann Jung Kampmann Krause Hartmann Neumann Roth Schuster Weber Winkler",
    ),
    (
        "Denmark",
        "Christian Morten Henrik Lars Jens Torben Soren Niels Jesper Jakob Simon Valdemar Mathias Tobias Kristian Bo Ulrik Asger Villads",
        "Aagaard Bisgaard Dalsgaard Kragh Graversen Hvidberg Juhl Klitgaard Lauritsen Mogensen Nygaard Overgaard Gadegaard Halberg Bastholm Vinther Westergaard Brix Lindholm Birk Kjeldgaard Dahl Ebbesen Frandsen Holst Kaergaard Lund Nissen Paludan Riis Stampe",
    ),
];

/// Current and famous professionals, and the PRD's example player. A generated name that
/// matches one (after `normal`) is redrawn. This list makes no claim to be complete; it
/// covers the names a random pairing of common names can plausibly reach, and the names
/// a player would recognise.
pub const BLOCKLIST: &[&str] = &[
    // The PRD's example player.
    "Luke Clanton",
    // Current tour players.
    "Scottie Scheffler", "Rory McIlroy", "Xander Schauffele", "Collin Morikawa", "Ludvig Aberg",
    "Wyndham Clark", "Patrick Cantlay", "Viktor Hovland", "Jon Rahm", "Bryson DeChambeau",
    "Brooks Koepka", "Dustin Johnson", "Cameron Smith", "Hideki Matsuyama", "Tommy Fleetwood",
    "Justin Thomas", "Jordan Spieth", "Max Homa", "Tony Finau", "Sahith Theegala", "Sungjae Im",
    "Tom Kim", "Si Woo Kim", "Byeong Hun An", "Matt Fitzpatrick", "Shane Lowry", "Tyrrell Hatton",
    "Sepp Straka", "Russell Henley", "Keegan Bradley", "Brian Harman", "Akshay Bhatia", "Sam Burns",
    "Cameron Young", "Chris Kirk", "Adam Scott", "Jason Day", "Min Woo Lee", "Robert MacIntyre",
    "Aaron Rai", "Nicolai Hojgaard", "Rasmus Hojgaard", "Tom Hoge", "Denny McCarthy", "Harris English",
    "Billy Horschel", "Corey Conners", "Taylor Pendrith", "Nick Taylor", "Mackenzie Hughes",
    "Adam Hadwin", "Davis Thompson", "Austin Eckroat", "Lucas Glover", "Eric Cole", "Stephan Jaeger",
    "Maverick McNealy", "Ben Griffin", "J.J. Spaun", "Andrew Novak", "Michael Kim", "Kurt Kitayama",
    "Justin Rose", "Sergio Garcia", "Phil Mickelson", "Tiger Woods", "Louis Oosthuizen",
    "Joaquin Niemann", "Abraham Ancer", "Talor Gooch", "Patrick Reed", "Bubba Watson",
    "Charl Schwartzel", "Branden Grace", "Dean Burmester", "Thomas Pieters", "Lee Westwood",
    "Ian Poulter", "Henrik Stenson", "Martin Kaymer", "Paul Casey", "Kevin Na", "Anirban Lahiri",
    "Marc Leishman", "Matt Wallace", "Tom McKibbin", "David Puig", "Caleb Surratt", "Matthieu Pavon",
    "Victor Perez", "Adrian Meronk", "Thorbjorn Olesen", "Alex Noren", "Ryan Fox", "Ewen Ferguson",
    "Jordan Smith", "Nick Dunlap", "Gordon Sargent", "Michael Thorbjornsen", "Jackson Koivun",
    "David Ford", "Christo Lamprecht", "Jose Luis Ballester", "Sam Bennett", "Neal Shipley",
    "Jacob Bridgeman", "Chandler Phillips", "Hayden Springer", "Will Zalatoris", "Davis Riley",
    "Rickie Fowler", "Gary Woodland", "Webb Simpson", "Kevin Kisner", "Matt Kuchar", "Daniel Berger",
    "Brandt Snedeker", "Kevin Streelman", "Ryan Moore", "Ryan Palmer", "Jason Kokrak", "Scott Brown",
    "Michael Thompson", "Matt Jones", "Andrew Putnam", "Martin Laird", "Russell Knox", "Danny Lee",
    "Sam Ryder", "Doug Ghim", "Nick Watney", "Ben Martin", "Scott Stallings", "Joel Dahmen",
    "Mark Hubbard", "Taylor Moore", "Ryan Gerard", "Sam Stevens", "Nick Hardy", "Peter Malnati",
    "Alex Smalley", "Ben Silverman", "Justin Lower", "Will Gordon", "Adam Svensson", "Lee Hodges",
    "Austin Cook", "Dylan Wu", "Brandon Wu", "Max McGreevy", "Erik van Rooyen", "Garrick Higgo",
    "Christiaan Bezuidenhout", "Thriston Lawrence", "Dylan Frittelli", "Aaron Wise", "Harry Hall",
    "Matt McCarty", "Patrick Rodgers", "Tom Lewis", "Andy Sullivan", "Eddie Pepperell",
    "Danny Willett", "Oliver Wilson", "Chris Wood", "Ross Fisher", "Luke Donald", "David Howell",
    "Richard Bland", "Laurie Canter", "Sam Horsfield", "Callum Shinkwin", "Daniel Brown",
    "John Parry", "Dan Bradbury", "Calum Hill", "Grant Forrest", "David Law", "Connor Syme",
    "Richie Ramsay", "Scott Jamieson", "Ryo Ishikawa", "Keita Nakajima", "Rikuya Hoshino",
    "Takumi Kanaya", "Ryo Hisatsune", "Kyoung-Hoon Lee", "Seonghyeon Kim", "Sung Kang",
    "Kristoffer Ventura", "Lucas Bjerregaard", "Joakim Lagergren", "Sebastian Soderberg",
    "Vincent Norrman", "Adrian Otaegui", "Pablo Larrazabal", "Jorge Campillo", "Emiliano Grillo",
    "Alejandro Tosti", "Cameron Davis", "Lucas Herbert", "Elvis Smylie", "Seamus Power",
    "Matthias Schmid", "Yannik Paul", "Antoine Rozner", "Romain Langasque", "Mito Pereira",
    "Nicolas Echavarria", "Camilo Villegas", "Taylor Montgomery", "Patrick Fishburn",
    "Rasmus Neergaard-Petersen", "Kris Kim", "Preston Summerhays",
    // Famous names from the game's history.
    "Jack Nicklaus", "Arnold Palmer", "Gary Player", "Tom Watson", "Seve Ballesteros", "Nick Faldo",
    "Greg Norman", "Ernie Els", "Vijay Singh", "Fred Couples", "Payne Stewart", "Ben Hogan",
    "Sam Snead", "Byron Nelson", "Bobby Jones", "Lee Trevino", "Johnny Miller", "Tom Kite",
    "Curtis Strange", "Hale Irwin", "Raymond Floyd", "Bernhard Langer", "Sandy Lyle", "Ian Woosnam",
    "Jose Maria Olazabal", "Colin Montgomerie", "Davis Love", "David Duval", "Retief Goosen",
    "Padraig Harrington", "Darren Clarke", "Graeme McDowell", "Zach Johnson", "Stewart Cink",
    "Jim Furyk", "Angel Cabrera", "Trevor Immelman", "Y.E. Yang", "Bill Haas", "Francesco Molinari",
    "Jimmy Walker", "Jason Dufner", "Mark O'Meara", "Nick Price", "Tom Lehman", "Corey Pavin",
    "Lanny Wadkins", "Hal Sutton", "Peter Thomson", "Walter Hagen", "Gene Sarazen", "Harry Vardon",
    "Tom Morris", "Tony Jacklin", "Paul Lawrie", "John Daly", "Steve Elkington", "Mark Calcavecchia",
    "Justin Leonard", "Rich Beem", "Shaun Micheel", "Ben Curtis", "Todd Hamilton", "Michael Campbell",
    "Geoff Ogilvy", "Steve Stricker", "Paul McGinley", "Thomas Bjorn", "Jesper Parnevik",
    "Miguel Angel Jimenez", "Robert Karlsson", "K.J. Choi", "Isao Aoki", "Masashi Ozaki",
    "Shingo Katayama", "Mike Weir", "Stuart Appleby", "Aaron Baddeley", "Robert Allenby",
    "Tim Clark", "Rory Sabbatini", "Christy O'Connor", "Fuzzy Zoeller", "Craig Stadler",
    "Tom Weiskopf", "Billy Casper", "Julius Boros", "Ken Venturi", "Tony Lema", "Larry Nelson",
    "Hubert Green", "Scott Simpson", "Andy North", "Jerry Pate", "Lou Graham", "Orville Moody",
    "Lee Janzen", "Steve Jones", "Ernie Gonzalez", "Kenny Perry", "Chris DiMarco", "Ryan Fox",
];

/// Lower-case, letters and digits only, accents folded, so "Ludvig Åberg", "ludvig aberg"
/// and "Ludvig  Aberg" all compare equal.
pub fn normal(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for ch in name.chars() {
        let c = match ch {
            'à' | 'á' | 'â' | 'ä' | 'å' | 'ã' | 'À' | 'Á' | 'Â' | 'Ä' | 'Å' | 'Ã' => 'a',
            'è' | 'é' | 'ê' | 'ë' | 'È' | 'É' | 'Ê' | 'Ë' => 'e',
            'ì' | 'í' | 'î' | 'ï' | 'Ì' | 'Í' | 'Î' | 'Ï' => 'i',
            'ò' | 'ó' | 'ô' | 'ö' | 'ø' | 'õ' | 'Ò' | 'Ó' | 'Ô' | 'Ö' | 'Ø' | 'Õ' => 'o',
            'ù' | 'ú' | 'û' | 'ü' | 'Ù' | 'Ú' | 'Û' | 'Ü' => 'u',
            'ñ' | 'Ñ' => 'n',
            'ç' | 'Ç' => 'c',
            'æ' | 'Æ' => 'a',
            c => c.to_ascii_lowercase(),
        };
        if c.is_ascii_alphanumeric() {
            out.push(c);
        }
    }
    out
}

/// Real golfers found on the lists after launch. Leaving a name out of the draw moves every
/// golfer drawn after it, and a save keeps its world as golfer ids, so a career would wake up
/// among strangers. `generate` draws as it did at launch, then gives these golfers a new family
/// name in place: same golfer, same id, same ranking points.
const LATE_BLOCKLIST: &[&str] = &["Chris Stroud"];

fn blocked_set() -> BTreeSet<String> {
    BLOCKLIST.iter().chain(LATE_BLOCKLIST).map(|b| normal(b)).collect()
}

pub fn is_blocked(name: &str) -> bool {
    blocked_set().contains(&normal(name))
}

fn lists() -> Vec<(&'static str, Vec<&'static str>, Vec<&'static str>)> {
    NAMES
        .iter()
        .map(|(c, f, l)| {
            // "Te Kani" is one family name: split on spaces, then rejoin the Maori particle.
            let mut last: Vec<&'static str> = Vec::new();
            let words: Vec<&'static str> = l.split(' ').collect();
            let mut i = 0;
            while i < words.len() {
                if words[i] == "Te" && i + 1 < words.len() {
                    last.push(if words[i + 1] == "Kani" { "Te Kani" } else { words[i + 1] });
                    i += 2;
                } else {
                    last.push(words[i]);
                    i += 1;
                }
            }
            (*c, f.split(' ').collect(), last)
        })
        .collect()
}

/// A country's names for club golfers: its ranked-field lists, then its `CLUB_NAMES`.
fn club_lists(country: &str) -> Option<(&'static str, Vec<&'static str>, Vec<&'static str>)> {
    let (c, mut firsts, mut lasts) = lists().into_iter().find(|(c, _, _)| *c == country)?;
    if let Some((_, f, l)) = CLUB_NAMES.iter().find(|(c, _, _)| *c == country) {
        firsts.extend(f.split(' '));
        lasts.extend(l.split(' '));
    }
    Some((c, firsts, lasts))
}

/// Every given-name and family-name pair the generator can reach that is on the blocklist.
/// The blocklist test uses it to prove the redraw is exercised, not just never needed.
pub fn reachable_blocked() -> Vec<String> {
    let blocked = blocked_set();
    let mut out = Vec::new();
    for (_, firsts, lasts) in lists() {
        for f in &firsts {
            for l in &lasts {
                let n = format!("{} {}", f, l);
                if blocked.contains(&normal(&n)) {
                    out.push(n);
                }
            }
        }
    }
    out
}

/// Countries weighted roughly by how many strong amateurs each produces.
const COUNTRY_WEIGHT: &[u32] = &[30, 10, 6, 5, 8, 6, 7, 6, 4, 4, 4, 3, 3, 2, 2];

fn pick_country(rng: &mut Rng) -> usize {
    let total: u32 = COUNTRY_WEIGHT.iter().sum();
    let mut r = rng.below(total as u64) as u32;
    for (i, w) in COUNTRY_WEIGHT.iter().enumerate() {
        if r < *w {
            return i;
        }
        r -= *w;
    }
    COUNTRY_WEIGHT.len() - 1
}

/// Build the field. Same seed, same field, on every platform.
pub fn generate(seed: u64, size: usize) -> Vec<Golfer> {
    let (mut out, mut taken) = draw(seed, size);
    let late: BTreeSet<String> = LATE_BLOCKLIST.iter().map(|b| normal(b)).collect();
    let blocked = blocked_set();
    for g in out.iter_mut().filter(|g| late.contains(&normal(&g.name()))) {
        let (_, _, lasts) = club_lists(&g.country).expect("every ranked country has lists");
        let start = Rng::new(seed_of(&[seed, 0x6c61_7465, g.id as u64])).below(lasts.len() as u64) as usize;
        let last = (0..lasts.len())
            .map(|k| lasts[(start + k) % lasts.len()])
            .find(|l| {
                let n = normal(&format!("{} {}", g.first, l));
                !blocked.contains(&n) && !taken.contains(&n)
            })
            .expect("a family name is free for a renamed golfer");
        taken.insert(normal(&format!("{} {}", g.first, last)));
        g.last = last.to_string();
    }
    out
}

/// The field as drawn, before `LATE_BLOCKLIST` renames, and every name it used.
fn draw(seed: u64, size: usize) -> (Vec<Golfer>, BTreeSet<String>) {
    let lists = lists();
    let blocked: BTreeSet<String> = BLOCKLIST.iter().map(|b| normal(b)).collect();
    let mut rng = Rng::new(seed_of(&[seed, 0x6669_656c_64]));
    let mut taken: BTreeSet<String> = BTreeSet::new();
    let mut out = Vec::with_capacity(size);
    for id in 0..size {
        // A crowded country is left after 40 tries, so the loop always ends while the
        // lists hold more pairs than the field needs.
        let (country, first, last) = 'draw: loop {
            let (country, firsts, lasts) = &lists[pick_country(&mut rng)];
            for _ in 0..40 {
                let f = *rng.pick(firsts);
                let l = *rng.pick(lasts);
                let n = normal(&format!("{} {}", f, l));
                if !blocked.contains(&n) && !taken.contains(&n) {
                    taken.insert(n);
                    break 'draw (*country, f, l);
                }
            }
        };
        // Tier mix: juniors and college players fill most amateur fields.
        let t = rng.f64();
        let tier = if t < 0.36 {
            Tier::Junior
        } else if t < 0.68 {
            Tier::College
        } else if t < 0.80 {
            Tier::Elite
        } else {
            Tier::MidAm
        };
        let age = match tier {
            Tier::Junior => 14 + rng.below(5) as u32,
            Tier::College => 18 + rng.below(5) as u32,
            Tier::Elite => 19 + rng.below(6) as u32,
            Tier::MidAm | Tier::Club => 25 + rng.below(21) as u32,
        };
        // Mean score against par on a championship setup. Elite amateurs average about
        // even par; the deep end of a national junior field sits near 80.
        let base = match tier {
            Tier::Junior => 4.6,
            Tier::College => 2.6,
            Tier::Elite => 1.2,
            Tier::MidAm | Tier::Club => 3.4,
        };
        let skill = base + 2.0 * rng.normal();
        let skill = if skill < -3.5 { -3.5 + 0.2 * rng.f64() } else { skill };
        // Better players are steadier: spread grows with skill.
        let spread = (2.5 + 0.12 * skill + 0.35 * rng.normal()).clamp(2.1, 4.2);
        let speed = match tier {
            Tier::Junior => 104.0,
            Tier::College => 112.0,
            Tier::Elite => 113.0,
            Tier::MidAm | Tier::Club => 106.0,
        } + 5.0 * rng.normal()
            - 0.6 * skill;
        let tempo = (3.0 + 0.18 * rng.normal()).clamp(2.4, 3.6);
        let miss = *rng.pick(&[Miss::Hook, Miss::Slice, Miss::Thin, Miss::Heavy, Miss::Push, Miss::Pull]);
        let composure = (0.45 + 0.18 * rng.normal() - 0.03 * skill).clamp(0.05, 0.95);
        out.push(Golfer {
            id: id as u32,
            first: first.to_string(),
            last: last.to_string(),
            country: country.to_string(),
            age,
            tier,
            skill,
            spread,
            speed: speed.clamp(88.0, 128.0),
            tempo,
            miss,
            composure,
        });
    }
    (out, taken)
}

/// How many club golfers a career gets: enough for a 144-player state amateur in a week
/// when a smaller country runs out of names first.
pub const CLUB_SIZE: usize = 600;

/// The club golfers of one country, appended after the ranked field. The ranked field is the
/// world's competitive amateurs: its median golfer is about a +0.5 index and almost nobody in
/// it is above 3. A club championship or county amateur drawn only from it is as strong as a
/// national event, which put a new 1.8 golfer last in every local event they simmed. Real local
/// fields are mostly members: these average about a 3 index, nine in ten between +0.5 and 7
/// (the ruleset's own entry limits are 9.0 for a club championship and 5.0 for a county amateur).
///
/// Ids continue from the ranked field's, so `field[id]` still finds every golfer. Names come
/// from that country's lists, never repeat a ranked golfer's and are never blocked; a country
/// whose lists run out gets fewer club golfers, and its local events fill from ranked golfers.
/// The stream is separate from `generate`'s, so the ranked field is unchanged.
pub fn club(seed: u64, country: &str, size: usize, ranked: &[Golfer]) -> Vec<Golfer> {
    let Some((country, firsts, lasts)) = club_lists(country) else {
        return Vec::new();
    };
    let (firsts, lasts) = (&firsts, &lasts);
    let blocked = blocked_set();
    let mut taken: BTreeSet<String> = ranked.iter().map(|g| normal(&g.name())).collect();
    let tag = country.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100_0000_01b3));
    let mut rng = Rng::new(seed_of(&[seed, 0x636c_7562, tag]));
    let first_id = ranked.len() as u32;
    let mut out = Vec::with_capacity(size);
    'golfer: for i in 0..size {
        let mut name = None;
        for _ in 0..60 {
            let f = *rng.pick(firsts);
            let l = *rng.pick(lasts);
            let n = normal(&format!("{} {}", f, l));
            if !blocked.contains(&n) && !taken.contains(&n) {
                taken.insert(n);
                name = Some((f, l));
                break;
            }
        }
        let Some((first, last)) = name else { break 'golfer };
        // Members of every age: some juniors, most of them grown-ups with jobs.
        let age = if rng.f64() < 0.15 { 15 + rng.below(4) as u32 } else { 19 + rng.below(46) as u32 };
        let skill = 7.5 + 2.6 * rng.normal();
        let skill = if skill < 1.0 { 1.0 + 0.3 * rng.f64() } else { skill };
        let spread = (2.5 + 0.12 * skill + 0.35 * rng.normal()).clamp(2.1, 4.2);
        let speed = (102.0 + 6.0 * rng.normal() - 0.6 * skill - if age > 50 { 0.4 * (age - 50) as f64 } else { 0.0 }).clamp(88.0, 128.0);
        let tempo = (3.0 + 0.18 * rng.normal()).clamp(2.4, 3.6);
        let miss = *rng.pick(&[Miss::Hook, Miss::Slice, Miss::Thin, Miss::Heavy, Miss::Push, Miss::Pull]);
        let composure = (0.45 + 0.18 * rng.normal() - 0.03 * skill).clamp(0.05, 0.95);
        out.push(Golfer {
            id: first_id + i as u32,
            first: first.to_string(),
            last: last.to_string(),
            country: country.to_string(),
            age,
            tier: Tier::Club,
            skill,
            spread,
            speed,
            tempo,
            miss,
            composure,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_field_has_three_thousand_plus_distinct_golfers() {
        let f = generate(1, FIELD_SIZE);
        assert!(f.len() >= 3000);
        let names: BTreeSet<String> = f.iter().map(|g| normal(&g.name())).collect();
        assert_eq!(names.len(), f.len(), "every golfer has a name of their own");
    }

    #[test]
    fn the_same_seed_builds_the_same_field() {
        assert_eq!(generate(42, 500), generate(42, 500));
        assert_ne!(generate(42, 50), generate(43, 50));
    }

    #[test]
    fn no_generated_name_is_a_real_professional() {
        // The redraw has to be doing work: real names are reachable from the name lists.
        let reachable = reachable_blocked();
        assert!(reachable.len() >= 5, "the test would prove little if few blocked names were reachable: {reachable:?}");
        assert!(is_blocked("Luke Clanton") && is_blocked("luke  clanton") && is_blocked("Ludvig Åberg"));
        let blocked = blocked_set();
        for seed in 0..40u64 {
            for g in generate(seed, FIELD_SIZE) {
                assert!(!blocked.contains(&normal(&g.name())), "seed {seed} produced {}", g.name());
                assert!(!g.name().contains("Clanton"));
            }
        }
    }

    #[test]
    fn late_blocked_names_are_renamed_in_place() {
        let late: BTreeSet<String> = LATE_BLOCKLIST.iter().map(|b| normal(b)).collect();
        let mut renamed = 0;
        for seed in 0..40u64 {
            let (drawn, _) = draw(seed, FIELD_SIZE);
            let field = generate(seed, FIELD_SIZE);
            assert_eq!(drawn.len(), field.len());
            for (d, g) in drawn.iter().zip(&field) {
                if late.contains(&normal(&d.name())) {
                    renamed += 1;
                    assert_ne!(d.last, g.last, "seed {seed} kept {}", d.name());
                    assert_eq!(Golfer { last: d.last.clone(), ..g.clone() }, *d, "seed {seed}: only the family name changes");
                } else {
                    assert_eq!(d, g, "seed {seed}: golfer {} moved", d.id);
                }
            }
            let names: BTreeSet<String> = field.iter().map(|g| normal(&g.name())).collect();
            assert_eq!(names.len(), field.len(), "seed {seed}: a rename repeated a name");
        }
        assert!(renamed > 0, "no seed drew a late-blocked name, so the rename went untested");
    }

    #[test]
    fn abilities_sit_in_an_amateur_range() {
        let f = generate(7, FIELD_SIZE);
        let elite: Vec<&Golfer> = f.iter().filter(|g| g.tier == Tier::Elite).collect();
        let junior: Vec<&Golfer> = f.iter().filter(|g| g.tier == Tier::Junior).collect();
        let mean = |v: &[&Golfer]| v.iter().map(|g| g.skill).sum::<f64>() / v.len() as f64;
        assert!(mean(&elite) < mean(&junior), "elite amateurs score lower than juniors");
        assert!(f.iter().all(|g| g.skill >= -3.5 && g.spread >= 2.1 && g.spread <= 4.2));
        assert!(f.iter().all(|g| (88.0..=128.0).contains(&g.speed)));
        assert!(f.iter().filter(|g| g.tier == Tier::MidAm).all(|g| g.age >= 25));
    }

    #[test]
    fn club_golfers_are_local_weaker_and_named_apart() {
        let f = generate(7, FIELD_SIZE);
        let index = |g: &Golfer| g.skill - 1.0 - 0.97 * g.spread;
        let median = |mut v: Vec<f64>| {
            v.sort_by(|a, b| a.partial_cmp(b).unwrap());
            v[v.len() / 2]
        };
        let c = club(7, "United States", CLUB_SIZE, &f);
        assert_eq!(c.len(), CLUB_SIZE);
        assert!(c.iter().enumerate().all(|(i, g)| g.id as usize == f.len() + i), "ids follow the ranked field's");
        assert!(c.iter().all(|g| g.country == "United States" && g.tier == Tier::Club));
        let ranked_mid = median(f.iter().map(index).collect());
        let club_mid = median(c.iter().map(index).collect());
        assert!(ranked_mid < 1.0 && (2.0..4.5).contains(&club_mid), "ranked median {ranked_mid:.1}, club median {club_mid:.1}");
        // Most can enter a club championship (9.0), and about half a county amateur (5.0)... or more.
        let under = |x: f64| c.iter().filter(|g| index(g) <= x).count() as f64 / c.len() as f64;
        assert!(under(9.0) > 0.95 && (0.6..0.9).contains(&under(5.0)), "{} {}", under(9.0), under(5.0));
        let ranked_names: BTreeSet<String> = f.iter().map(|g| normal(&g.name())).collect();
        let blocked = blocked_set();
        let mut seen = BTreeSet::new();
        for g in &c {
            let n = normal(&g.name());
            assert!(!ranked_names.contains(&n) && !blocked.contains(&n) && seen.insert(n), "{}", g.name());
        }
        // The ranked field is untouched, and every playable country fills its club from its own
        // names plus its CLUB_NAMES, with no name listed twice.
        assert_eq!(generate(7, FIELD_SIZE), f);
        let mut sizes = Vec::new();
        for (country, _, _) in CLUB_NAMES {
            let (_, firsts, lasts) = club_lists(country).expect("every club list is a ranked country's");
            assert_eq!(firsts.iter().collect::<BTreeSet<_>>().len(), firsts.len(), "{country}: a given name is listed twice");
            assert_eq!(lasts.iter().collect::<BTreeSet<_>>().len(), lasts.len(), "{country}: a family name is listed twice");
            let members = club(7, country, CLUB_SIZE, &f);
            // Local boards are mostly club golfers: no family name may be one in sixteen of them.
            let mut counts = std::collections::BTreeMap::new();
            for g in &members {
                *counts.entry(g.last.as_str()).or_insert(0usize) += 1;
            }
            let most = counts.values().max().copied().unwrap_or(0);
            assert!(most * 16 <= members.len(), "{country}: {most} of {} share a family name", members.len());
            sizes.push((*country, members.len()));
        }
        assert!(sizes.iter().all(|(_, n)| *n == CLUB_SIZE), "{sizes:?}");
        assert!(club(7, "Atlantis", CLUB_SIZE, &f).is_empty());
    }
}
