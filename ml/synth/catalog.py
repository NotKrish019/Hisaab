"""Realistic product and supplier catalog for the cosmetics and hosiery/garments trade."""

COSMETICS = [
    # (name, hsn, rate range in rupees)
    ("Lakme Eyeconic Kajal", "3304", (140, 170)),
    ("Lakme 9to5 Primer Matte 30ml", "3304", (340, 400)),
    ("Lakme Sun Expert SPF50 50ml", "3304", (220, 260)),
    ("Maybelline Fit Me Foundation 128", "3304", (380, 420)),
    ("Maybelline Colossal Kajal", "3304", (150, 175)),
    ("Maybelline Sensational Lipstick", "3304", (190, 230)),
    ("Elle18 Nail Pop", "3304", (40, 55)),
    ("Elle18 Color Pops Lipstick", "3304", (90, 110)),
    ("Himalaya Lip Balm 10g", "3304", (80, 95)),
    ("Himalaya Purifying Neem Face Wash 100ml", "3304", (120, 140)),
    ("Ponds Bright Beauty Cream 50g", "3304", (150, 180)),
    ("Ponds Dreamflower Talc 100g", "3304", (60, 75)),
    ("Nivea Soft Cream 100ml", "3304", (180, 210)),
    ("Vaseline Body Lotion 200ml", "3304", (170, 200)),
    ("Garnier Micellar Water 125ml", "3304", (160, 190)),
    ("Blue Heaven Kajal Pencil", "3304", (25, 35)),
    ("Sugar Matte Lipstick", "3304", (320, 380)),
    ("Lotus Herbals Safe Sun 50g", "3304", (190, 230)),
    ("Streax Hair Colour Natural Black", "3305", (60, 75)),
    ("Parachute Advansed Hair Oil 200ml", "3305", (95, 115)),
    ("Dabur Vatika Shampoo 340ml", "3305", (190, 220)),
    ("Gillette Guard Razor", "8212", (20, 28)),
    ("Veet Hair Removal Cream 50g", "3307", (85, 100)),
    ("Fogg Body Spray 150ml", "3307", (180, 220)),
]

HOSIERY = [
    ("Rupa Frontline Vest 80cm", "6109", (85, 100)),
    ("Rupa Frontline Vest 85cm", "6109", (90, 105)),
    ("Rupa Frontline Vest 90cm", "6109", (95, 110)),
    ("Dollar Bigboss Vest 90cm", "6109", (100, 115)),
    ("Lux Cozi Brief M", "6107", (55, 70)),
    ("Lux Cozi Brief L", "6107", (58, 72)),
    ("Jockey Trunk 1015 L", "6107", (210, 240)),
    ("Amul Macho Vest 85cm", "6109", (80, 95)),
    ("VIP Frenchie Brief XL", "6107", (90, 110)),
    ("Cotton Leggings Free Size", "6104", (110, 130)),
    ("Ladies Nighty Printed", "6108", (180, 230)),
    ("Kids T-Shirt Round Neck", "6109", (75, 95)),
    ("Mens Cotton Socks Pack of 3", "6115", (90, 120)),
    ("Ladies Camisole Free Size", "6109", (70, 90)),
    ("Thermal Inner Set M", "6107", (320, 380)),
    ("Cotton Handkerchief Pack of 6", "6213", (60, 80)),
    ("Sports Bra 34B", "6212", (140, 170)),
    ("Mens Track Pant XL", "6103", (260, 320)),
]

SUPPLIERS = {
    "cosmetics": [
        "Glamour Cosmetics Distributors",
        "Shringar Beauty Agencies",
        "Radhe Cosmetic Traders",
        "Sai Enterprises",
        "New India Cosmetics",
        "Laxmi Marketing",
        "Krishna Beauty World",
    ],
    "hosiery": [
        "Shree Balaji Hosiery",
        "Kanpur Garment House",
        "Ganesh Hosiery Mart",
        "Mahavir Textiles",
        "Om Sai Garments",
        "Jai Ambe Hosiery",
        "Gupta Hosiery Store",
    ],
}

CITIES = [
    ("Kanpur", "09"),
    ("Lucknow", "09"),
    ("Delhi", "07"),
    ("Jaipur", "08"),
    ("Indore", "23"),
    ("Surat", "24"),
    ("Ludhiana", "03"),
    ("Kolkata", "19"),
]

STREETS = [
    "Shop No. 14, Naya Ganj",
    "22 Main Bazar Road",
    "Gali No. 3, Sadar Bazar",
    "First Floor, Cloth Market",
    "45 Station Road",
    "Plot 7, Transport Nagar",
]
