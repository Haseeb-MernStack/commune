// Answers the question a failed backup leaves open: was the dump pointed at the
// wrong database, or at the right one with nothing in it?
//
// Only the database name and the number of collections are printed. These Actions
// logs are public, so the collection names and their sizes stay out of the log.

/* global db, print -- provided by mongosh, which runs this file */

const names = db.getCollectionNames().sort();
print("database: " + db.getName());
print("collections: " + names.length);
