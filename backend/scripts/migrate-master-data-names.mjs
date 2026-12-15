import mongoose from 'mongoose';

const apply = process.argv.includes('--apply');
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('MONGODB_URI is required.');

// Change only name constraints in these catalogs; leave all identity, account,
// relationship, version and routing indexes intact.
const targets = [
  { collection: 'departments', codeField: 'code' },
  { collection: 'positions', codeField: 'code' },
  { collection: 'roles', codeField: 'key' },
  { collection: 'form_groups', codeField: 'code' },
];

try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, autoIndex: false });
  const db = mongoose.connection.db;
  console.log(`${apply ? 'Apply' : 'Dry run'}: ${db.databaseName}`);
  for (const { collection: collectionName, codeField } of targets) {
    if (!await db.listCollections({ name: collectionName }, { nameOnly: true }).hasNext()) {
      console.log(`${collectionName}: not created yet; schema will create the correct indexes.`);
      continue;
    }
    const collection = db.collection(collectionName);
    const indexes = await collection.listIndexes().toArray();
    const codeIndex = indexes.find((index) => index.unique === true
      && Object.keys(index.key).length === 1 && index.key[codeField] === 1 && !index.partialFilterExpression);
    if (!codeIndex) {
      console.log(`${collectionName}: ensure unique ${codeField}.`);
      // Establish code uniqueness before removing any name constraint.
      if (apply) await collection.createIndex({ [codeField]: 1 }, { unique: true, name: `${codeField}_1` });
    }
    const nameIndexes = indexes.filter((index) => index.unique === true
      && Object.keys(index.key).some((field) => field === 'name' || field === 'nameNormalized')
      && !Object.keys(index.key).some((field) => field === 'code' || field === 'key'));
    for (const index of nameIndexes) {
      console.log(`${collectionName}: remove unique name index ${index.name}.`);
      if (apply) await collection.dropIndex(index.name);
    }
    if (apply) {
      await collection.createIndex({ nameNormalized: 1 }, { name: 'nameNormalized_1' });
      console.log(`${collectionName}: names may repeat; ${codeField} remains unique.`);
    }
  }
} finally {
  await mongoose.disconnect();
}
