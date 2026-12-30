// Both-sides coverage for the sitemap searchStr link: index.html
// updateSitemap() generates the URLs, searchStr.html must render them.
// The existing search-str.spec.js locks searchStr generation behavior
// (regex prefixes, en only); this file locks the exact URLs the sitemap
// emits and the exact rendered string each one produces.
//
// Contract notes (probed 2026-12-22 against the local checkout):
//   - updateSitemap() writes escaped XML text (&lt;loc&gt;...&amp;...) into
//     #feedbackBox for manual copy - there are NO real <a> anchors, so the
//     round-trip uses loadLocal()/goto, never a click. The box is ~49MB of
//     text, so wait once and read once (same trap as render-options.spec.js).
//   - URL template: searchStr.html?mon=<mon>&cp=<league>&l=<lang>, league
//     in 500/1500/2500/ML, lang in en/fr/de/es/it/ja/ko/pt-br/zh. Each
//     <loc> carries all nine hreflang alternates. pt-br, not bare pt:
//     checkURI's "l" case only matches a #lang option first token.
//   - On searchStr.html, checkURI() sets mon/cp/l in URL order, then
//     buildSearchString() runs; updateURI() pushStates a canonical URL
//     (adds r=, drops &l= for en, keeps it for other langs) and sets the
//     title last - the title is the completion signal.
// Goldens captured 2026-12-22 from the verified lab searchStr.html via
// loadLocal(); the full URL space was previously validated 42,732/42,732
// pre-#63-merge. Sample only (8 of ~42k) - never the full space here.
// Probes: 2026-12-22.

const { test, expect } = require('@playwright/test');
const { loadLocal } = require('../fixtures/siteHarness');

// Sample: 4 mons x all four sitemap leagues x en/fr/pt-br (+ de extra).
// url is the exact sitemap <loc> query; finalUrl is what updateURI()
// pushStates after the build; output is the exact #output golden.
const SAMPLES = [
  { mon: "Bulbasaur", cp: "1500", l: "en",
    url: "/searchStr.html?mon=Bulbasaur&cp=1500&l=en", finalUrl: "https://pvpivs.com/searchStr.html?mon=Bulbasaur&cp=1500&r=f_f_f_10_f_f",
    title: "PvP IVs - Bulbasaur Great League Search String", output: "1&!3*,3-4attack&!3*,3-4defense&!3*,3-4hp&!3*,cp15,cp48-49,cp81-82,cp114-116,cp147-149,cp180-183,cp213-216,cp246-250,cp279-284,cp312-313,cp315-317,cp344-349,cp375-381,cp406-407,cp409,cp411-412,cp437,cp439-442,cp444,cp469-470,cp472,cp474,cp476,cp500,cp502-507,cp531,cp533,cp535,cp537,cp539,cp562,cp564,cp566-567,cp569,cp571,cp594,cp596,cp598,cp600-603,cp625,cp627,cp629-630,cp632,cp634,cp656,cp658,cp661,cp663-664,cp666,cp687,cp690,cp692-693,cp695,cp698,cp719,cp721,cp724,cp727,cp729-730,cp750,cp753,cp755-756,cp758-759,cp761,cp781,cp784,cp787,cp790,cp793,cp813,cp815,cp818-819,cp822,cp825,cp844,cp847,cp850,cp853-854,cp856-857,cp875,cp878,cp881-882,cp885,cp888,cp906,cp910,cp913,cp916-917,cp920,cp938,cp941,cp944-945,cp948-949,cp952&!3*,hp13,hp23,hp30,hp36,hp40-41,hp45,hp49,hp52-53,hp56-57,hp59-60,hp62-63,hp65-68,hp70-73,hp75-104&!0*&!1*&!2*,4*" },
  { mon: "Bulbasaur", cp: "500", l: "fr",
    url: "/searchStr.html?mon=Bulbasaur&cp=500&l=fr", finalUrl: "https://pvpivs.com/searchStr.html?mon=Bulbasaur&cp=500&r=f_f_f_10_f_f&l=fr",
    title: "PvP IVs - Bulbasaur Little Leagues Search String", output: "1&!1*,0-1attaque&!1*,2-4défense&!1*,2-4pv&!1*,pc13,pc42-43,pc72,pc101,pc130-131,pc160,pc189-190,pc218-219,pc247-248,pc277-278,pc304-306,pc332-334,pc360-361,pc387-389,pc415-417,pc443-445,pc470-473,pc498-500&!1*,pv12-13,pv22-23,pv29-30,pv34-36,pv39-41,pv43-45,pv47-49,pv51-81&!2*,1attaque&!2*,3-4défense&!2*,3-4pv&!2*,pc14,pc44,pc74,pc104,pc134,pc164,pc194,pc224-225,pc255,pc285,pc313,pc342,pc370,pc399,pc427,pc456,pc484-485&!2*,pv13,pv23,pv30,pv36,pv41,pv45,pv49,pv53,pv56-57,pv59-60,pv62-63,pv65-66,pv68,pv70-71,pv73,pv75-76,pv78&!0*&!3*" },
  { mon: "Bulbasaur", cp: "2500", l: "pt-br",
    url: "/searchStr.html?mon=Bulbasaur&cp=2500&l=pt-br", finalUrl: "https://pvpivs.com/searchStr.html?mon=Bulbasaur&cp=2500&r=f_f_10_f_f&l=pt-br",
    title: "PvP IVs - Bulbasaur Ultra League Search String", output: "1&!0*,0ataque&!0*,2defesa&!0*,4ps&!0*,pc13,pc42,pc71,pc100,pc129,pc158,pc186,pc215,pc244,pc273,pc300,pc328,pc355,pc382,pc410,pc437,pc465,pc492,pc519,pc547,pc574,pc601,pc629,pc656,pc683&!0*,ps13,ps23,ps30,ps36,ps41,ps45,ps49,ps53,ps57,ps60,ps63,ps66,ps68,ps71,ps73,ps76,ps78,ps81,ps83,ps85,ps87,ps89,ps91,ps93,ps95&!1*,0-1ataque&!1*,3-4defesa&!1*,2-3ps&!1*,pc13,pc42,pc71-72,pc100-101,pc129-130,pc158-159,pc188-189,pc217-218,pc246-247,pc275-276,pc302-304,pc330-332,pc357-359,pc385,pc387,pc412-415,pc440,pc442,pc467-468,pc470,pc495-498,pc522-523,pc525,pc550-551,pc553,pc577-578,pc580-581,pc605-606,pc608,pc632-633,pc636,pc660-661,pc663-664,pc688,pc691&!1*,ps12-13,ps22-23,ps29-30,ps35,ps39-40,ps43-44,ps47-48,ps51-52,ps54-55,ps57-93&!2*,1ataque&!2*,3-4defesa&!2*,3-4ps&!2*,pc14,pc44,pc74,pc104-105,pc134-135,pc164-165,pc194-195,pc224-226,pc254-256,pc284-286,pc312-313,pc315,pc340,pc342,pc344,pc369-370,pc372,pc397,pc399,pc401,pc426-427,pc430,pc454,pc456,pc458,pc482,pc484-485,pc487,pc511,pc513,pc515,pc539,pc541-542,pc544,pc568,pc570,pc573,pc596,pc598-599,pc601,pc624,pc627,pc630,pc653,pc655-656,pc659,pc681,pc684,pc687,pc710,pc712-713,pc716&!2*,ps13,ps23,ps30,ps36,ps40-41,ps45,ps49,ps52-53,ps56-57,ps59-60,ps62-63,ps65-68,ps70-73,ps75-95&!3*" },
  { mon: "Venusaur", cp: "ML", l: "en",
    url: "/searchStr.html?mon=Venusaur&cp=ML&l=en", finalUrl: "https://pvpivs.com/searchStr.html?mon=Venusaur&cp=ML&r=f_10_f_f_f",
    title: "PvP IVs - Venusaur Master League Search String", output: "1&!3*,3-4attack&!3*,3-4defense&!3*,3-4hp&!3*,cp15,cp48-49,cp81-82,cp114-116,cp148-149,cp181-183,cp214-216,cp247-250,cp280-284,cp313,cp315-317,cp345-349,cp376-381,cp407,cp409-412,cp439-442,cp444,cp470,cp472,cp474,cp476,cp502-507,cp533,cp535,cp537,cp539,cp564,cp566-569,cp571,cp596,cp598,cp600-603,cp627,cp629-630,cp632,cp634,cp658,cp661,cp663-664,cp666,cp690,cp692-693,cp695,cp698,cp721,cp724,cp726-727,cp729-730,cp753,cp755-756,cp758-759,cp761,cp784,cp787,cp790,cp793,cp815,cp818-819,cp821-822,cp825,cp847,cp850,cp853-854,cp856-857,cp878,cp881-882,cp884-885,cp888,cp910,cp913,cp916-917,cp920,cp941,cp944-945,cp948-949,cp952&!3*,hp13,hp23,hp30,hp36,hp40-41,hp45,hp49,hp52-53,hp56-57,hp59-60,hp62-63,hp65-68,hp70-73,hp75-104&!0*&!1*&!2*,4*" },
  { mon: "Machop", cp: "1500", l: "pt-br",
    url: "/searchStr.html?mon=Machop&cp=1500&l=pt-br", finalUrl: "https://pvpivs.com/searchStr.html?mon=Machop&cp=1500&r=f_f_10_f_f&l=pt-br",
    title: "PvP IVs - Machop Great League Search String", output: "66&!3*,3-4ataque&!3*,3-4defesa&!3*,3-4ps&!3*,pc17-18,pc55-56,pc94-95,pc132-133,pc170-172,pc208-210,pc246-248,pc284-287,pc322-325,pc360-364,pc396-400,pc432-437,pc468-473,pc504-508,pc510,pc540-546,pc576-577,pc579-582,pc612-613,pc615-617,pc619,pc648-649,pc651-655,pc684-685,pc687-690,pc692,pc720,pc722-726,pc728,pc757-758,pc760-763,pc765,pc793-794,pc796-799,pc801,pc829-830,pc832-835,pc837,pc865-866,pc868-870,pc872,pc874,pc901-902,pc904-908,pc910,pc937-938,pc941-944,pc947,pc973-974,pc977-979,pc981,pc983,pc1009-1010,pc1013-1014,pc1016-1017,pc1020,pc1045,pc1047,pc1049-1053,pc1056,pc1081,pc1083,pc1085,pc1087-1088,pc1090,pc1093&!3*,ps17,ps30-31,ps39-40,ps47,ps53-54,ps59-60,ps64-65,ps69-70,ps73-74,ps77-79,ps81-82,ps85-86,ps88-93,ps95-96,ps98-99,ps101-102,ps104-105,ps107-136&!0*&!1*&!2*,4*" },
  { mon: "Machop", cp: "ML", l: "fr",
    url: "/searchStr.html?mon=Machop&cp=ML&l=fr", finalUrl: "https://pvpivs.com/searchStr.html?mon=Machop&cp=ML&r=f_10_f_f&l=fr",
    title: "PvP IVs - Machop Master League Search String", output: "66&!3*,3-4attaque&!3*,3-4défense&!3*,3-4pv&!3*,pc17-18,pc55-56,pc94-95,pc132-133,pc170-172,pc208-210,pc246-248,pc284-287,pc322-325,pc360-364,pc396-400,pc432-437,pc468-473,pc504-508,pc510,pc540-546,pc576-577,pc579-582,pc612-613,pc615-617,pc619,pc648-649,pc651-655,pc684-685,pc687-690,pc692,pc720,pc722-726,pc728,pc757-758,pc760-763,pc765,pc793-794,pc796-799,pc801,pc829-830,pc832-835,pc837,pc865-866,pc868-870,pc872,pc874,pc901-902,pc904-908,pc910,pc937-938,pc941-944,pc947,pc973-974,pc977-979,pc981,pc983,pc1009-1010,pc1013-1014,pc1016-1017,pc1020,pc1045,pc1047,pc1049-1053,pc1056,pc1081,pc1083,pc1085,pc1087-1088,pc1090,pc1093&!3*,pv17,pv30-31,pv39-40,pv47,pv53-54,pv59-60,pv64-65,pv69-70,pv73-74,pv77-79,pv81-82,pv85-86,pv88-93,pv95-96,pv98-99,pv101-102,pv104-105,pv107-136&!0*&!1*&!2*,4*" },
  { mon: "Venusaur", cp: "1500", l: "de",
    url: "/searchStr.html?mon=Venusaur&cp=1500&l=de", finalUrl: "https://pvpivs.com/searchStr.html?mon=Venusaur&cp=1500&r=f_10_f_f_f_f&l=de",
    title: "PvP IVs - Venusaur Great League Search String", output: "1&!1*,0-1angriffs-wert&!1*,2-4verteidigungs-wert&!1*,2-4kp&!1*,wp13,wp42-43,wp72,wp101,wp130-131,wp159-160,wp188-189,wp218-219,wp247-248,wp276-278,wp304-305,wp331-333,wp359-361,wp387-389,wp414-417,wp442-444,wp469-472,wp497-500,wp525-528,wp552-555,wp580-583&!1*,kp12-13,kp22-23,kp29-30,kp34-36,kp39-41,kp43-45,kp47-49,kp51-87&!2*,1angriffs-wert&!2*,4verteidigungs-wert&!2*,3kp&!2*,wp14,wp44,wp75,wp105,wp136,wp166,wp197,wp227,wp258,wp288,wp317,wp346,wp375,wp404,wp433,wp462,wp491,wp519,wp548,wp577&!2*,kp13,kp23,kp30,kp36,kp41,kp45,kp49,kp53,kp56,kp59,kp62,kp65,kp68,kp70,kp73,kp75,kp78,kp80,kp82,kp84&!0*&!3*" },
  { mon: "Pidgeot", cp: "1500", l: "fr",
    url: "/searchStr.html?mon=Pidgeot&cp=1500&l=fr", finalUrl: "https://pvpivs.com/searchStr.html?mon=Pidgeot&cp=1500&r=f_10_f_f_f&l=fr",
    title: "PvP IVs - Pidgeot Great League Search String", output: "16&!1*,0-1attaque&!1*,3-4défense&!1*,3-4pv&!1*,pc10,pc25,pc42,pc59-60,pc76-77,pc94-95,pc111-112,pc128-129,pc145-147,pc162-164,pc179-180,pc195-197,pc211-213,pc227-230,pc244-246,pc260-263,pc276-279,pc293-296,pc309-312,pc325-328,pc341-345,pc358-361,pc374-378,pc390-394,pc407-411,pc423-427,pc439-444&!1*,pv12,pv21-22,pv28-29,pv33-34,pv38-39,pv42-43,pv46-47,pv49-50,pv52-53,pv55-59,pv61-93&!2*,1attaque&!2*,4défense&!2*,4pv&!2*,pc10,pc26,pc44,pc62,pc79,pc97,pc115,pc133,pc151,pc169,pc186,pc203,pc220,pc236,pc253,pc270,pc287,pc304,pc321,pc338,pc355,pc372,pc389,pc406,pc423,pc439&!2*,pv12,pv22,pv29,pv34,pv39,pv43,pv47,pv50,pv53,pv57,pv59,pv62,pv65,pv67,pv69,pv72,pv74,pv76,pv78,pv80,pv82,pv84,pv86,pv88,pv90-91&!0*&!3*" },
];

// Public-only delta vs lab: the updateSitemap test in lab is omitted
// here - public PR #182 removed the internal updateSitemap tool from
// index.html, so that test cannot run on public.
// The 8 searchStr.html golden tests below are shipping-site coverage and
// are kept unchanged.

for (const { mon, cp, l, url, finalUrl, title, output } of SAMPLES) {
  test('searchStr.html sitemap URL renders golden: ' + mon + ' ' + cp + ' ' + l, async ({ page }) => {
    await loadLocal(page, url);

    // updateURI() runs last: title is the done signal, and #output must
    // equal the golden byte for byte (not a prefix).
    await expect(page).toHaveTitle(title);
    await expect(page.locator('#output')).toHaveValue(output);
    await expect(page.locator('#errorBox')).toHaveText('');
    // Round-trip: r= added, &l= kept for non-en, dropped for en.
    expect(page.url()).toBe(finalUrl);
  });
}
