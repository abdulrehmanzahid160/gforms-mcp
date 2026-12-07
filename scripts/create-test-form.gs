/**
 * Creates the gforms-mcp test form: every automatable question type, a regex
 * rule, "Other" options, sections with "go to section based on answer", and
 * email collection set to "Responder input".
 *
 * How to use:
 *   1. Open https://script.new (signed in to Google)
 *   2. Replace everything there with this file, then press Save (Ctrl+S)
 *   3. Choose createGformsMcpTestForm in the toolbar and click Run
 *   4. Allow access (it's your own script: Advanced → Go to project → Allow)
 *   5. Copy the "Share this link" URL from the Execution log
 *
 * File-upload questions can't be created from Apps Script; add one by hand if needed.
 */
function createGformsMcpTestForm() {
  const form = FormApp.create("gforms-mcp test (all question types)");
  form.setDescription(
    "Public test form for gforms-mcp (github.com/abdulrehmanzahid160/gforms-mcp). Use fake answers only.",
  );
  const notes = [];

  // Email: "Responder input" (a typed email field, no sign-in needed).
  try {
    form.setEmailCollectionType(FormApp.EmailCollectionType.RESPONDER_INPUT);
  } catch (e) {
    notes.push("Set Settings → Responses → Collect email addresses → Responder input by hand.");
  }
  // Anyone with the link can answer, without signing in.
  try {
    form.setRequireLogin(false);
  } catch (e) {
    // Only exists for Workspace (school/company) accounts.
  }
  form.setLimitOneResponsePerUser(false);
  form.setAcceptingResponses(true);

  // ---- Page 1 ----------------------------------------------------------------
  form.addTextItem().setTitle("Full name").setRequired(true);

  form
    .addTextItem()
    .setTitle("Phone")
    .setHelpText("10 digits")
    .setValidation(
      FormApp.createTextValidation()
        .requireTextMatchesPattern("^[0-9]{10}$")
        .setHelpText("Enter 10 digits.")
        .build(),
    );

  form.addParagraphTextItem().setTitle("About you");

  const sectionItem = form.addMultipleChoiceItem().setTitle("Section").setRequired(true);

  form
    .addMultipleChoiceItem()
    .setTitle("Favourite season")
    .setChoiceValues(["Summer", "Winter", "Spring"])
    .showOtherOption(true);

  form
    .addCheckboxItem()
    .setTitle("Interests")
    .setChoiceValues(["Music", "Sports", "Reading"])
    .showOtherOption(true);

  form.addListItem().setTitle("City").setChoiceValues(["Lahore", "Karachi", "Islamabad"]);

  form.addScaleItem().setTitle("Satisfaction").setBounds(1, 5).setLabels("Poor", "Great");

  try {
    form
      .addRatingItem()
      .setTitle("Rate us")
      .setRatingScaleLevel(5)
      .setRatingIcon(FormApp.RatingIconType.STAR);
  } catch (e) {
    notes.push('Add a "Rating" question named "Rate us" by hand (not available to this script).');
  }

  form
    .addGridItem()
    .setTitle("Rate sessions")
    .setRows(["Morning", "Evening"])
    .setColumns(["Bad", "OK", "Good"]);

  form
    .addCheckboxGridItem()
    .setTitle("Available days")
    .setRows(["Week 1", "Week 2"])
    .setColumns(["Mon", "Tue", "Wed"]);

  form.addDateItem().setTitle("Birthday");
  form.addDateTimeItem().setTitle("Appointment");
  form.addTimeItem().setTitle("Arrival time");
  form.addDurationItem().setTitle("Duration");

  // ---- Page 2 (A and B land here) ------------------------------------------------
  const page2 = form.addPageBreakItem().setTitle("Section 2: Extra");
  form.addTextItem().setTitle("Favourite colour");

  // ---- Page 3 (only C lands here) ------------------------------------------------
  const page3 = form.addPageBreakItem().setTitle("Section 3: Only for C");
  // A page break's "go to" applies to the page BEFORE it: after page 2, submit.
  page3.setGoToPage(FormApp.PageNavigationType.SUBMIT);
  form.addTextItem().setTitle("Why C?").setRequired(true);

  // "Go to section based on answer" on "Section". (Apps Script rejects "Other"
  // combined with navigation, so "Other" lives on "Favourite season" instead.)
  sectionItem.setChoices([
    sectionItem.createChoice("A", FormApp.PageNavigationType.CONTINUE),
    sectionItem.createChoice("B", page2),
    sectionItem.createChoice("C", page3),
  ]);

  // Newer Google accounts create forms unpublished; publish so the link works.
  try {
    if (typeof form.setPublished === "function") form.setPublished(true);
  } catch (e) {
    notes.push('Click "Publish" at the top of the form editor.');
  }

  const url = form.getPublishedUrl();
  let shortUrl = url;
  try {
    shortUrl = form.shortenFormUrl(url);
  } catch (e) {}

  Logger.log("Share this link with Claude: %s", shortUrl);
  Logger.log("Full link: %s", url);
  Logger.log("Edit the form: %s", form.getEditUrl());
  for (const n of notes) Logger.log("TO DO BY HAND: %s", n);
}
