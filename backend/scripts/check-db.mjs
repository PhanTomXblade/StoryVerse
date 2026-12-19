import 'dotenv/config';
import mongoose from 'mongoose';

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('Set MONGODB_URI in backend/.env.');
  process.exitCode = 1;
} else {
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    await mongoose.connection.db.command({ ping: 1 });
    console.log('MongoDB is reachable.');
  } catch {
    console.error('Could not reach MongoDB. Check MONGODB_URI and make sure the database server is running.');
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
