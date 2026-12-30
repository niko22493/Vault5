// Sin esto solo se incluyen los caracteres ASCII y las tildes saldrían como «?».
const spanish = { glyphs: 'latin-ext', extraGlyphs: '…“”‘’–—×€™®©' };

export default { fonts: { 'Barlow-Medium': spanish, 'Barlow-Bold': spanish } };
